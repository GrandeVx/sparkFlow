import type { LlmProvider } from '@spark-flow/core';
import { setImmediate as tick } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app';
import type { StudioClient } from '../studio-client';
import type { LlmClient } from '../llm/client';
import type { CommandResult, CommandRunner } from '../llm/command';
import { createServices, type Service } from './service';

const startArgv = ['/usr/bin/sudo', '-n', '/usr/bin/systemctl', 'restart', 'qwen38-flash-supervisor.service'];
const stopArgv = ['/usr/bin/sudo', '-n', '/usr/bin/systemctl', 'start', 'qwen38-flash-stop.service'];
const showArgv = ['/usr/bin/systemctl', 'show', '-p', 'ActiveState', '--value', 'qwen38-flash-supervisor.service'];
// Without a unit: our command and the provider's answers are all there is.
const qwen: LlmProvider = {
  id: 'qwen38',
  label: 'Qwen3.8',
  baseUrl: 'http://llm.test:8888',
  model: 'qwen3.8-flash-next',
  vision: true,
  start: startArgv,
  stop: stopArgv,
  startTimeoutSec: 600,
};
// With one: systemd says whether it is still loading.
const unitQwen: LlmProvider = { ...qwen, unit: 'qwen38-flash-supervisor.service' };
const plain: LlmProvider = { id: 'small', label: 'Small', baseUrl: 'http://small.test', model: 'small-1', vision: false };

// A clock that moves only when the test moves it.
function fakeClock() {
  let now = Date.parse('2026-11-11T10:00:00Z');
  let sleepers: { at: number; wake: () => void }[] = [];
  return {
    now: () => now,
    sleep: (ms: number) => new Promise<void>((wake) => (sleepers = [...sleepers, { at: now + ms, wake }])),
    async advance(ms: number) {
      now += ms;
      const due = sleepers.filter((one) => one.at <= now);
      sleepers = sleepers.filter((one) => one.at > now);
      due.forEach((one) => one.wake());
      await settle();
    },
  };
}
const settle = async () => {
  for (let i = 0; i < 10; i++) await tick();
};

// `systemctl show` answers at once with `unit` (or fails like a missing binary when it is null); every other command
// ends when the test ends it, or when it is killed (then with no exit code).
function fakeCommands() {
  let calls: { argv: readonly string[]; timeoutMs: number; aborted: () => boolean; end: (result: CommandResult) => void }[] = [];
  let shows = 0;
  // `units`: a unit's own state, over `unit`.
  const state = { unit: 'active' as string | null, units: {} as Record<string, string> };
  const run: CommandRunner = async (argv, timeoutMs, signal) => {
    if (argv[1] === 'show') {
      shows += 1;
      if (state.unit === null) throw Object.assign(new Error('spawn /usr/bin/systemctl ENOENT'), { code: 'ENOENT' });
      expect(argv.slice(0, 5)).toEqual(showArgv.slice(0, 5));
      return { code: 0, timedOut: false, output: `${state.units[argv[5] ?? ''] ?? state.unit}\n` };
    }
    return new Promise((resolve) => {
      calls = [...calls, { argv, timeoutMs, aborted: () => signal.aborted, end: resolve }];
      signal.addEventListener('abort', () => resolve({ code: null, timedOut: false, output: 'killed' }));
    });
  };
  return {
    run,
    state,
    calls: () => calls,
    shows: () => shows,
    end: (i: number, code: number, timedOut = false) => calls[i]?.end({ code, timedOut, output: `exit ${code}` }),
  };
}

let clock: ReturnType<typeof fakeClock>;
let commands: ReturnType<typeof fakeCommands>;
let up: boolean;
let jobs: { id: string; title: string; status: string }[];
let released: number;
let inFlight: number;
let activity: string | null;
let cancelled: string[];

const studio: Pick<StudioClient, 'jobs' | 'releaseMemory'> = {
  jobs: async () => jobs,
  releaseMemory: async () => {
    released += 1;
    return { ok: true };
  },
};
const make = (over: Partial<Parameters<typeof createServices<LlmProvider>>[0]> = {}) =>
  createServices<LlmProvider>({
    providers: [qwen, plain],
    reachable: async () => up,
    studio,
    runs: { runsOn: () => inFlight, cancelRunsOn: (id) => (cancelled = [...cancelled, id]), studioActivity: async () => activity },
    run: commands.run,
    clock,
    pollMs: 5000,
    ...over,
  });
const withUnit = () => make({ providers: [unitQwen] });
const state = async (services: ReturnType<typeof make>, provider = qwen) => (await services.view(provider, up))?.state;
const argvs = () => commands.calls().map((call) => call.argv);
// Lets the follower reach its deadline: ten minutes of polls.
const pastTimeout = async () => {
  for (let waited = 0; waited <= 600_000; waited += 5000) await clock.advance(5000);
};

beforeEach(() => {
  clock = fakeClock();
  commands = fakeCommands();
  up = false;
  jobs = [
    { id: 'old', title: 'Done take', status: 'done' },
    { id: 'bad', title: 'Bad take', status: 'failed' },
    { id: 'gone', title: 'Gone take', status: 'cancelled' },
  ];
  released = 0;
  inFlight = 0;
  activity = null;
  cancelled = [];
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('LLM services', () => {
  it('has no service for a provider without commands, and refuses to start or stop it', async () => {
    const services = make();
    expect(await services.view(plain, true)).toBeUndefined();
    expect((await services.start('small')).status).toBe(404);
    expect((await services.stop('small', true)).status).toBe(404);
    expect((await services.start('nope')).status).toBe(404);
    expect(argvs()).toEqual([]);
    // No unit: systemctl is never asked.
    expect(await state(services)).toBe('stopped');
    expect(commands.shows()).toBe(0);
  });

  it('starts: releases Studio memory, runs the command, is starting until it answers, then running', async () => {
    const services = make();
    expect((await services.start('qwen38')).status).toBe(202);
    expect(released).toBe(1);
    expect(commands.calls().map((call) => [call.argv, call.timeoutMs])).toEqual([[startArgv, 600_000]]);
    expect(await state(services)).toBe('starting');
    // A second start while starting does nothing.
    expect((await services.start('qwen38')).status).toBe(202);
    expect(argvs()).toHaveLength(1);
    expect(released).toBe(1);
    await clock.advance(5000);
    expect(await state(services)).toBe('starting');
    up = true;
    await clock.advance(5000);
    expect(await services.view(qwen, true)).toEqual({ state: 'running', since: '2026-11-11T10:00:10.000Z' });
    // The command ending later changes nothing.
    commands.end(0, 1);
    await clock.advance(5000);
    expect(await state(services)).toBe('running');
  });

  it('refuses to start while Studio has any job not known to be over, saying which, and runs nothing', async () => {
    for (const status of ['running', 'queued', 'preparing', '']) {
      jobs = [{ id: 'a', title: 'Portrait · sf-ab12cd34', status }, { id: 'b', title: 'Old', status: 'done' }];
      const refused = await make().start('qwen38');
      expect(refused.status, status).toBe(409);
      expect(refused.body, status).toEqual({
        error: `Studio is busy with "Portrait" (${status || 'status unknown'}): start Qwen3.8 once Studio is idle`,
      });
    }
    expect(released).toBe(0);
    expect(argvs()).toEqual([]);
  });

  it('refuses to start while our runner has work in Studio, or Studio cannot be asked or its memory released', async () => {
    activity = 'The flow "M2 check" has a run in Studio';
    expect((await make().start('qwen38')).body).toEqual({ error: 'The flow "M2 check" has a run in Studio: start Qwen3.8 once it has finished' });
    activity = null;
    const down = make({ studio: { ...studio, jobs: () => Promise.reject(new TypeError('fetch failed')) } });
    expect((await down.start('qwen38')).status).toBe(409);
    const stuck = make({ studio: { ...studio, releaseMemory: async () => ({ ok: false, status: 500, error: 'no' }) } });
    expect((await stuck.start('qwen38')).status).toBe(502);
    expect(argvs()).toEqual([]);
  });

  it('does not start one that already answers', async () => {
    up = true;
    const services = make();
    expect((await services.start('qwen38')).status).toBe(200);
    expect(await state(services)).toBe('running');
    expect(released).toBe(0);
    expect(argvs()).toEqual([]);
  });

  it('fails when the start command fails', async () => {
    const services = make();
    await services.start('qwen38');
    commands.end(0, 1);
    await clock.advance(5000);
    expect(await services.view(qwen, false)).toMatchObject({ state: 'failed', error: 'The start command failed (exit 1)' });
  });

  it('fails when it does not answer in time, and kills the start command', async () => {
    const services = make();
    await services.start('qwen38');
    await clock.advance(5000);
    expect(commands.calls()[0]?.aborted()).toBe(false);
    await pastTimeout();
    expect(await services.view(qwen, false)).toMatchObject({ state: 'failed', error: 'Qwen3.8 did not answer within 10 min' });
    expect(commands.calls()[0]?.aborted()).toBe(true);
  });

  it('keeps Studio waiting while a start is checked or followed, not once it runs', async () => {
    const services = make();
    expect(await services.studioBlocked()).toBeNull();
    await services.start('qwen38');
    expect(await services.studioBlocked()).toBe(
      'Qwen3.8 is loading into memory, so Studio cannot run now: wait until it has loaded, then stop it to free the memory',
    );
    up = true;
    await clock.advance(5000);
    expect(await services.studioBlocked()).toBeNull();
  });

  it('stops: runs the stop command, is stopping, then stopped once it no longer answers', async () => {
    up = true;
    const services = make();
    expect((await services.stop('qwen38', false)).status).toBe(202);
    expect(argvs()).toEqual([stopArgv]);
    expect(await state(services)).toBe('stopping');
    expect((await services.stop('qwen38', false)).status).toBe(202);
    expect(argvs()).toHaveLength(1);
    expect((await services.start('qwen38')).status).toBe(409);
    up = false;
    commands.end(0, 0);
    await settle();
    expect(await state(services)).toBe('stopped');
  });

  it('fails a stop whose command fails or after which it still answers', async () => {
    up = true;
    const services = make();
    await services.stop('qwen38', false);
    commands.end(0, 2);
    await settle();
    // It still answers, so it is running; the error stays until the next start or stop.
    expect(await services.view(qwen, true)).toMatchObject({ state: 'running', error: 'The stop command failed (exit 2)' });
    await services.stop('qwen38', false);
    commands.end(1, 0);
    await settle();
    expect(await services.view(qwen, false)).toMatchObject({ state: 'failed', error: 'Qwen3.8 still answers after the stop command' });
    await services.stop('qwen38', false);
    expect(await services.view(qwen, false)).toEqual({ state: 'stopping', since: expect.any(String) });
  });

  it('refuses a stop while our LLM runs are in flight, unless forced, which cancels them first', async () => {
    up = true;
    inFlight = 2;
    const services = make();
    expect(await services.stop('qwen38', false)).toEqual({
      status: 409,
      body: { error: '2 LLM nodes are writing answers with Qwen3.8: stopping it cuts them off', runs: 2 },
    });
    expect(argvs()).toEqual([]);
    expect((await services.stop('qwen38', true)).status).toBe(202);
    expect(cancelled).toEqual(['qwen38']);
    expect(argvs()).toEqual([stopArgv]);
  });

  it('without a unit, stops a start in progress: the start command is killed and its follower writes nothing', async () => {
    const services = make();
    await services.start('qwen38');
    expect(commands.calls()[0]?.aborted()).toBe(false);
    await services.stop('qwen38', false);
    expect(commands.calls()[0]?.aborted()).toBe(true);
    expect(await state(services)).toBe('stopping');
    up = true;
    await clock.advance(5000);
    expect((await services.view(qwen, true))?.state).toBe('stopping');
    up = false;
    commands.end(1, 0);
    await settle();
    expect(await state(services)).toBe('stopped');
  });

  it('after a restart, derives the state from whether the provider answers', async () => {
    const services = make();
    expect((await services.view(qwen, true))?.state).toBe('running');
    expect((await services.view(qwen, false))?.state).toBe('stopped');
    expect((await make().view(qwen, false))?.state).toBe('stopped');
  });
});

describe('LLM services with a systemd unit', () => {
  it('stays starting while the unit is activating, past our timeout; fails once it is not and nothing answers', async () => {
    const services = withUnit();
    await services.start('qwen38');
    commands.state.unit = 'activating';
    await pastTimeout();
    // Our command is killed (it only waits), the service is still loading.
    expect(commands.calls()[0]?.aborted()).toBe(true);
    expect(await state(services, unitQwen)).toBe('starting');
    expect(await services.studioBlocked()).not.toBeNull();
    commands.state.unit = 'failed';
    await clock.advance(5000);
    expect(await services.view(unitQwen, false)).toMatchObject({ state: 'failed', error: 'Qwen3.8 did not answer within 10 min' });
    expect(await services.studioBlocked()).toBeNull();
  });

  it('does not fail on a failed command while the unit is activating, and runs once it answers', async () => {
    const services = withUnit();
    await services.start('qwen38');
    commands.state.unit = 'activating';
    commands.end(0, 1);
    await clock.advance(5000);
    expect(await state(services, unitQwen)).toBe('starting');
    up = true;
    await clock.advance(5000);
    expect(await state(services, unitQwen)).toBe('running');
  });

  it('after a restart of our server, an activating unit is starting: Start does not restart it, Stop is refused', async () => {
    commands.state.unit = 'activating';
    const services = withUnit();
    expect(await state(services, unitQwen)).toBe('starting');
    expect(await services.studioBlocked()).not.toBeNull();
    expect((await services.start('qwen38')).status).toBe(202);
    expect(await services.stop('qwen38', true)).toEqual({
      status: 409,
      body: { error: 'Qwen3.8 is still loading; wait for it to finish, then stop it' },
    });
    expect(released).toBe(0);
    expect(argvs()).toEqual([]);
    // It loads, or it gives up.
    commands.state.unit = 'active';
    expect((await services.view(unitQwen, true))?.state).toBe('running');
    const other = withUnit();
    commands.state.unit = 'activating';
    expect(await state(other, unitQwen)).toBe('starting');
    commands.state.unit = 'failed';
    expect(await other.view(unitQwen, false)).toMatchObject({ state: 'failed', error: 'Qwen3.8 stopped loading without answering (its unit is failed)' });
  });

  it('refuses a stop during its own start, before systemd reports activating', async () => {
    const services = withUnit();
    await services.start('qwen38');
    expect((await services.stop('qwen38', false)).status).toBe(409);
    expect(commands.calls()[0]?.aborted()).toBe(false);
    expect(argvs()).toEqual([startArgv]);
  });

  it('reads a unit that is active but silent as stopped, and works like no unit when systemctl is missing', async () => {
    const services = withUnit();
    expect(await state(services, unitQwen)).toBe('stopped');
    commands.state.unit = null;
    expect(await state(services, unitQwen)).toBe('stopped');
    expect((await services.start('qwen38')).status).toBe(202);
    expect(argvs()).toEqual([startArgv]);
  });
});

describe('LLM service routes', () => {
  const llm: LlmClient = { providers: [qwen, plain], reachable: async () => up, complete: () => Promise.reject(new Error('unused')) };
  const appOf = () => createApp({ studioUrl: 'http://studio.test', allowedHosts: ['localhost'], llm, llmServices: make() });

  it('runs only the configured command, whatever the request carries', async () => {
    const app = appOf();
    const res = await app.request('/app-api/llm/providers/qwen38/start?cmd=rm', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ start: ['/bin/rm', '-rf', '/'], argv: ['/bin/sh'], startTimeoutSec: 1 }),
    });
    expect(res.status).toBe(202);
    expect(commands.calls().map((call) => [call.argv, call.timeoutMs])).toEqual([[startArgv, 600_000]]);
    expect((await app.request('/app-api/llm/providers/..%2Fqwen38/start', { method: 'POST' })).status).toBe(404);
  });

  it('refuses a body over 1 KB on start and stop', async () => {
    const app = appOf();
    const big = JSON.stringify({ force: true, pad: 'x'.repeat(2000) });
    for (const action of ['start', 'stop']) {
      const res = await app.request(`/app-api/llm/providers/qwen38/${action}`, { method: 'POST', body: big });
      expect(res.status, action).toBe(413);
    }
    expect(argvs()).toEqual([]);
  });

  it('lists the service state only for a provider with commands, and validates a stop body', async () => {
    const app = appOf();
    expect(await (await app.request('/app-api/llm/providers')).json()).toEqual([
      { id: 'qwen38', label: 'Qwen3.8', model: 'qwen3.8-flash-next', vision: true, reachable: false, service: { state: 'stopped', since: '2026-11-11T10:00:00.000Z' } },
      { id: 'small', label: 'Small', model: 'small-1', vision: false, reachable: false },
    ]);
    expect((await app.request('/app-api/llm/providers/qwen38/stop', { method: 'POST', body: '{"force":"yes"}' })).status).toBe(400);
    expect((await app.request('/app-api/llm/providers/qwen38/stop', { method: 'POST', body: 'not json' })).status).toBe(400);
    expect((await app.request('/app-api/llm/providers/qwen38/stop', { method: 'POST' })).status).toBe(202);
  });
});

describe('an LLM and a video engine', () => {
  const ltxStart = ['/usr/bin/sudo', '-n', '/usr/bin/systemctl', 'start', 'spark-flow-ltx.service'];
  const ltx: Service = { id: 'ltx25', label: 'LTX-2.5', start: ltxStart, stop: ['/usr/bin/sudo', '-n', '/usr/bin/systemctl', 'stop', 'spark-flow-ltx.service'], startTimeoutSec: 120, engine: true };
  const unitLtx: Service = { ...ltx, unit: 'spark-flow-ltx.service' };
  // Which of the two answers.
  let answering: Set<string>;
  const both = () => createServices<Service>({ ...base(), providers: [qwen, ltx], reachable: async (one) => answering.has(one.id) });
  const base = () => ({
    studio,
    // Our runs are on LTX only.
    runs: { runsOn: (id: string) => (id === 'ltx25' ? inFlight : 0), cancelRunsOn: (id: string) => (cancelled = [...cancelled, id]), studioActivity: async () => activity },
    run: commands.run,
    clock,
    pollMs: 5000,
  });
  beforeEach(() => (answering = new Set()));

  it('starts the engine like an LLM: Studio idle, its idle memory released, its command run', async () => {
    const services = both();
    expect((await services.start('ltx25')).status).toBe(202);
    expect(released).toBe(1);
    expect(commands.calls().map((call) => [call.argv, call.timeoutMs])).toEqual([[ltxStart, 120_000]]);
    expect(await services.studioBlocked()).toBe(
      'LTX-2.5 is loading into memory, so Studio cannot run now: wait until it has loaded, then stop it to free the memory',
    );
  });

  it('refuses to start one while the other is loading or running, and starts nothing', async () => {
    const services = both();
    await services.start('ltx25');
    expect(await services.start('qwen38')).toEqual({ status: 409, body: { error: 'LTX-2.5 is loading: stop it before starting Qwen3.8, as both do not fit in memory' } });
    answering = new Set(['ltx25']);
    await clock.advance(5000);
    expect((await services.start('qwen38')).body).toEqual({ error: 'LTX-2.5 is running: stop it before starting Qwen3.8, as both do not fit in memory' });
    // An LLM started outside our UI counts too.
    const other = both();
    answering = new Set(['qwen38']);
    expect((await other.start('ltx25')).body).toEqual({ error: 'Qwen3.8 is running: stop it before starting LTX-2.5, as both do not fit in memory' });
    expect(argvs()).toEqual([ltxStart]);
    expect(released).toBe(1);
  });

  it('keeps Studio waiting while the engine is loaded, not only while it loads; an LLM that runs does not', async () => {
    const services = both();
    answering = new Set(['qwen38']);
    expect(await services.studioBlocked()).toBeNull();
    answering = new Set(['ltx25']);
    expect(await services.studioBlocked()).toBe('LTX-2.5 is loaded, so Studio cannot run now: stop it on a Video node to free the memory');
    answering = new Set();
    expect(await services.studioBlocked()).toBeNull();
  });

  it("refuses a stop while Video nodes render on it, unless forced, which cancels them", async () => {
    answering = new Set(['ltx25']);
    inFlight = 1;
    const services = both();
    expect(await services.stop('ltx25', false)).toEqual({
      status: 409,
      body: { error: 'A Video node is rendering with LTX-2.5: stopping it cuts it off', runs: 1 },
    });
    // The LLM has none of them: its stop is not refused.
    expect((await services.stop('qwen38', false)).status).toBe(202);
    expect((await services.stop('ltx25', true)).status).toBe(202);
    expect(cancelled).toEqual(['ltx25']);
  });

  it('counts the engine as loaded while its unit is up or our runs are on it, whatever its health answers', async () => {
    const services = createServices<Service>({ ...base(), providers: [qwen, unitLtx], reachable: async (one) => answering.has(one.id) });
    const loaded = 'LTX-2.5 is loaded, so Studio cannot run now: stop it on a Video node to free the memory';
    commands.state.units = { 'spark-flow-ltx.service': 'active' };
    answering = new Set(['ltx25']);
    expect(await services.view(unitLtx, true)).toMatchObject({ state: 'running' });
    // A slow health answer: still running, still loaded.
    answering = new Set();
    expect(await services.view(unitLtx, false)).toMatchObject({ state: 'running' });
    expect(await services.studioBlocked()).toBe(loaded);
    expect((await services.start('qwen38')).body).toEqual({ error: 'LTX-2.5 is running: stop it before starting Qwen3.8, as both do not fit in memory' });
    // The unit gone but a run of ours still on it.
    commands.state.units = { 'spark-flow-ltx.service': 'inactive' };
    inFlight = 1;
    expect(await services.view(unitLtx, false)).toMatchObject({ state: 'running' });
    expect(await services.studioBlocked()).toBe(loaded);
    inFlight = 0;
    expect(await services.view(unitLtx, false)).toMatchObject({ state: 'stopped' });
    expect(await services.studioBlocked()).toBeNull();
  });

  it("clears Studio for each engine run as for a start, and says why it did not", async () => {
    const services = both();
    expect(await services.clearForRun('ltx25')).toBeNull();
    expect(released).toBe(1);
    activity = 'The flow "Fox" has a run in Studio';
    expect(await services.clearForRun('ltx25')).toEqual({ status: 409, error: 'The flow "Fox" has a run in Studio: run LTX-2.5 once it has finished, as both do not fit in memory' });
    activity = null;
    jobs = [...jobs, { id: 'live', title: 'Harbour · sf-0a1b', status: 'queued' }];
    expect(await services.clearForRun('ltx25')).toEqual({ status: 409, error: 'Studio is busy with "Harbour" (queued): run LTX-2.5 once Studio is idle' });
    jobs = [];
    const refusing = createServices<Service>({ ...base(), studio: { jobs: async () => [], releaseMemory: async () => ({ ok: false, status: 500, error: 'no' }) }, providers: [ltx], reachable: async () => false });
    expect(await refusing.clearForRun('ltx25')).toEqual({ status: 502, error: "Studio's idle memory could not be released, so the LTX-2.5 run was not sent" });
    expect(released).toBe(1);
  });
});
