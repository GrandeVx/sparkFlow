import type { LlmProvider } from '@spark-flow/core';
import { setImmediate as tick } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app';
import type { StudioClient } from '../studio-client';
import type { CommandResult, CommandRunner } from './command';
import type { LlmClient } from './client';
import { llmServices } from './service';

const startArgv = ['/usr/bin/sudo', '-n', '/usr/bin/systemctl', 'start', 'qwen38-flash-supervisor.service'];
const stopArgv = ['/usr/bin/sudo', '-n', '/opt/ai/qwen38/stop.sh'];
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

// Commands that end when the test ends them; a kill (the signal) ends one with no exit code.
function fakeCommands() {
  let calls: { argv: readonly string[]; timeoutMs: number; end: (result: CommandResult) => void }[] = [];
  const run: CommandRunner = (argv, timeoutMs, signal) =>
    new Promise((resolve) => {
      calls = [...calls, { argv, timeoutMs, end: resolve }];
      signal.addEventListener('abort', () => resolve({ code: null, timedOut: false, output: 'killed' }));
    });
  return {
    run,
    calls: () => calls,
    end: (i: number, code: number, timedOut = false) => calls[i]?.end({ code, timedOut, output: `exit ${code}` }),
  };
}

let clock: ReturnType<typeof fakeClock>;
let commands: ReturnType<typeof fakeCommands>;
let up: boolean;
let jobs: { id: string; title: string; status: string }[];
let released: number;
let inFlight: number;
let cancelled: string[];

const studio: Pick<StudioClient, 'jobs' | 'releaseMemory'> = {
  jobs: async () => jobs,
  releaseMemory: async () => {
    released += 1;
    return { ok: true };
  },
};
const make = (over: Partial<Parameters<typeof llmServices>[0]> = {}) =>
  llmServices({
    providers: [qwen, plain],
    reachable: async () => up,
    studio,
    runs: { llmRuns: () => inFlight, cancelLlm: (id) => (cancelled = [...cancelled, id]) },
    run: commands.run,
    clock,
    pollMs: 5000,
    ...over,
  });
const state = (services: ReturnType<typeof make>) => services.view(qwen, up)?.state;

beforeEach(() => {
  clock = fakeClock();
  commands = fakeCommands();
  up = false;
  jobs = [{ id: 'old', title: 'Done take', status: 'done' }];
  released = 0;
  inFlight = 0;
  cancelled = [];
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('LLM services', () => {
  it('has no service for a provider without commands, and refuses to start or stop it', async () => {
    const services = make();
    expect(services.view(plain, true)).toBeUndefined();
    expect((await services.start('small')).status).toBe(404);
    expect((await services.stop('small', true)).status).toBe(404);
    expect((await services.start('nope')).status).toBe(404);
    expect(commands.calls()).toEqual([]);
  });

  it('starts: releases Studio memory, runs the command, is starting until it answers, then running', async () => {
    const services = make();
    expect(state(services)).toBe('stopped');
    const started = await services.start('qwen38');
    expect(started.status).toBe(202);
    expect(released).toBe(1);
    expect(commands.calls().map((call) => [call.argv, call.timeoutMs])).toEqual([[startArgv, 600_000]]);
    expect(state(services)).toBe('starting');
    // A second start while starting does nothing.
    expect((await services.start('qwen38')).status).toBe(202);
    expect(commands.calls()).toHaveLength(1);
    expect(released).toBe(1);
    await clock.advance(5000);
    expect(state(services)).toBe('starting');
    up = true;
    await clock.advance(5000);
    expect(services.view(qwen, true)).toEqual({ state: 'running', since: '2026-11-11T10:00:10.000Z' });
    // The command ending later changes nothing.
    commands.end(0, 1);
    await settle();
    expect(state(services)).toBe('running');
  });

  it('refuses to start while Studio runs or queues a job, saying which, and runs nothing', async () => {
    jobs = [
      { id: 'a', title: 'Portrait · sf-ab12cd34', status: 'running' },
      { id: 'b', title: 'Clip', status: 'queued' },
    ];
    const services = make();
    const refused = await services.start('qwen38');
    expect(refused).toEqual({
      status: 409,
      body: { error: 'Studio is running "Portrait" and has 1 queued ("Clip"): start the LLM once Studio is idle' },
    });
    expect(released).toBe(0);
    expect(commands.calls()).toEqual([]);
    expect(state(services)).toBe('stopped');
  });

  it('refuses to start when Studio cannot be asked or its memory not released', async () => {
    const down = make({ studio: { ...studio, jobs: () => Promise.reject(new TypeError('fetch failed')) } });
    expect((await down.start('qwen38')).status).toBe(409);
    const stuck = make({ studio: { ...studio, releaseMemory: async () => ({ ok: false, status: 500, error: 'no' }) } });
    expect((await stuck.start('qwen38')).status).toBe(502);
    expect(commands.calls()).toEqual([]);
  });

  it('does not start one that already answers', async () => {
    up = true;
    const services = make();
    expect((await services.start('qwen38')).status).toBe(200);
    expect(state(services)).toBe('running');
    expect(released).toBe(0);
    expect(commands.calls()).toEqual([]);
  });

  it('fails when the start command fails, and when it does not answer in time (killing the command)', async () => {
    const services = make();
    await services.start('qwen38');
    commands.end(0, 1);
    await settle();
    expect(services.view(qwen, false)).toMatchObject({ state: 'failed', error: 'The start command failed (exit 1)' });

    const slow = make();
    await slow.start('qwen38');
    await clock.advance(5000);
    for (let waited = 5000; waited < 600_000; waited += 5000) await clock.advance(5000);
    await clock.advance(5000);
    expect(slow.view(qwen, false)).toMatchObject({ state: 'failed', error: 'Qwen3.8 did not answer within 10 min' });
    // Killed: the fake ends a killed command at once.
    expect(commands.calls()).toHaveLength(2);
  });

  it('stops: runs the stop command, is stopping, then stopped once it no longer answers', async () => {
    up = true;
    const services = make();
    expect((await services.stop('qwen38', false)).status).toBe(202);
    expect(commands.calls().map((call) => call.argv)).toEqual([stopArgv]);
    expect(state(services)).toBe('stopping');
    expect((await services.stop('qwen38', false)).status).toBe(202);
    expect(commands.calls()).toHaveLength(1);
    expect((await services.start('qwen38')).status).toBe(409);
    up = false;
    commands.end(0, 0);
    await settle();
    expect(state(services)).toBe('stopped');
  });

  it('fails a stop whose command fails or after which it still answers', async () => {
    up = true;
    const services = make();
    await services.stop('qwen38', false);
    commands.end(0, 2);
    await settle();
    // It still answers, so it is running; the error stays until the next start or stop.
    expect(services.view(qwen, true)).toMatchObject({ state: 'running', error: 'The stop command failed (exit 2)' });
    await services.stop('qwen38', false);
    commands.end(1, 0);
    await settle();
    expect(services.view(qwen, false)).toMatchObject({ state: 'failed', error: 'Qwen3.8 still answers after the stop command' });
    await services.stop('qwen38', false);
    expect(services.view(qwen, false)).toEqual({ state: 'stopping', since: expect.any(String) });
  });

  it('refuses a stop while our LLM runs are in flight, unless forced, which cancels them first', async () => {
    up = true;
    inFlight = 2;
    const services = make();
    const refused = await services.stop('qwen38', false);
    expect(refused).toEqual({
      status: 409,
      body: { error: '2 LLM nodes are writing answers with Qwen3.8: stopping it cuts them off', runs: 2 },
    });
    expect(commands.calls()).toEqual([]);
    expect((await services.stop('qwen38', true)).status).toBe(202);
    expect(cancelled).toEqual(['qwen38']);
    expect(commands.calls().map((call) => call.argv)).toEqual([stopArgv]);
  });

  it('stops a start in progress: the start command is killed and its follower writes nothing', async () => {
    const services = make();
    await services.start('qwen38');
    await services.stop('qwen38', false);
    await settle();
    expect(state(services)).toBe('stopping');
    up = true;
    await clock.advance(5000);
    expect(services.view(qwen, true)?.state).toBe('stopping');
    up = false;
    commands.end(1, 0);
    await settle();
    expect(state(services)).toBe('stopped');
  });

  it('after a restart, derives the state from whether the provider answers', async () => {
    const services = make();
    expect(services.view(qwen, true)?.state).toBe('running');
    expect(services.view(qwen, false)?.state).toBe('stopped');
    expect(make().view(qwen, false)?.state).toBe('stopped');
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

  it('lists the service state only for a provider with commands, and validates a stop body', async () => {
    const app = appOf();
    const list = await (await app.request('/app-api/llm/providers')).json();
    expect(list).toEqual([
      { id: 'qwen38', label: 'Qwen3.8', model: 'qwen3.8-flash-next', vision: true, reachable: false, service: { state: 'stopped', since: '2026-11-11T10:00:00.000Z' } },
      { id: 'small', label: 'Small', model: 'small-1', vision: false, reachable: false },
    ]);
    expect((await app.request('/app-api/llm/providers/qwen38/stop', { method: 'POST', body: '{"force":"yes"}' })).status).toBe(400);
    expect((await app.request('/app-api/llm/providers/qwen38/stop', { method: 'POST', body: 'not json' })).status).toBe(400);
    expect((await app.request('/app-api/llm/providers/qwen38/stop', { method: 'POST' })).status).toBe(202);
  });
});
