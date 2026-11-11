import type { LlmProvider, LlmService } from '@spark-flow/core';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { setTimeout as sleep } from 'node:timers/promises';
import type { StudioClient } from '../studio-client';
import type { CommandRunner } from './command';

export type ServiceResult = {
  status: ContentfulStatusCode;
  body: { service: LlmService } | { error: string; runs?: number };
};

export type LlmServices = {
  // The service's state, brought in line with whether the provider answers now and, for one with a `unit`, whether
  // systemd is still starting it; undefined for a provider the server does not start and stop.
  view(provider: LlmProvider, reachable: boolean): Promise<LlmService | undefined>;
  start(id: string): Promise<ServiceResult>;
  // `force`: our LLM runs on it are cancelled first; without it, they make the stop refused.
  stop(id: string, force: boolean): Promise<ServiceResult>;
  // Why Studio must not be given work now: a service is loading into memory. Null when none is.
  loading(): Promise<string | null>;
};

type Options = {
  providers: readonly LlmProvider[];
  reachable(provider: LlmProvider): Promise<boolean>;
  studio: Pick<StudioClient, 'jobs' | 'releaseMemory'>;
  runs: { llmRuns(providerId: string): number; cancelLlm(providerId: string): void; studioActivity(): Promise<string | null> };
  run: CommandRunner;
  clock?: { now(): number; sleep(ms: number): Promise<void> };
  pollMs?: number;
};

const defaultStartTimeoutSec = 15 * 60;
const stopTimeoutMs = 5 * 60_000;
const unitTimeoutMs = 5000;
// Studio's job statuses that are over; any other, or one we cannot read, is work in progress.
const ended = new Set(['done', 'failed', 'cancelled']);
const minutes = (ms: number) => `${Math.round(ms / 60_000)} min`;
const realClock = { now: () => Date.now(), sleep: (ms: number) => sleep(ms) };

type Controlled = LlmProvider & { start: string[]; stop: string[] };

// Starts and stops the providers that carry `start` and `stop` commands. The commands come from the config file
// only; a request names the provider and nothing else. A start returns at once: the service is `starting` until it
// answers, `failed` when its command fails or it does not answer in time. For a provider with a `unit`, systemd has
// the last word: while the unit is activating the service is `starting` (after our timeout, or a restart of our
// server, too), and it cannot be stopped from here. Our process keeps no record across a restart.
export function llmServices({ providers, reachable, studio, runs, run, clock = realClock, pollMs = 5000 }: Options): LlmServices {
  const states = new Map<string, LlmService>();
  // Bumped by every start and stop, so the follower of an older one stops writing.
  const epochs = new Map<string, number>();
  // Kills the running start command when a stop overtakes it.
  const starts = new Map<string, AbortController>();
  // The follower of each start, while it follows: it, not `view`, moves a starting service on.
  const follows = new Map<string, () => boolean>();
  // Starts being checked: Studio gets no new work meanwhile.
  const checking = new Set<string>();
  // Starts and stops of one provider are checked one at a time.
  const queues = new Map<string, Promise<unknown>>();

  const bootedAt = new Date(clock.now()).toISOString();
  const stateOf = (id: string): LlmService => states.get(id) ?? { state: 'stopped', since: bootedAt };
  const set = (id: string, state: LlmService['state'], error?: string) =>
    states.set(id, { state, since: new Date(clock.now()).toISOString(), ...(error === undefined ? {} : { error }) });
  const begin = (id: string) => {
    const epoch = (epochs.get(id) ?? 0) + 1;
    epochs.set(id, epoch);
    starts.get(id)?.abort();
    return () => epochs.get(id) === epoch;
  };
  const ok = (id: string, status: ContentfulStatusCode = 202): ServiceResult => ({ status, body: { service: stateOf(id) } });
  const refuse = (status: ContentfulStatusCode, error: string, runCount?: number): ServiceResult => ({
    status,
    body: runCount === undefined ? { error } : { error, runs: runCount },
  });

  function serial(id: string, task: () => Promise<ServiceResult>): Promise<ServiceResult> {
    const next = (queues.get(id) ?? Promise.resolve()).then(task);
    queues.set(id, next.catch(() => undefined));
    return next;
  }

  const controlledList: Controlled[] = providers.flatMap((one) =>
    one.start !== undefined && one.stop !== undefined ? [{ ...one, start: one.start, stop: one.stop }] : [],
  );
  const controlled = (id: string) => controlledList.find((one) => one.id === id);

  const logResult = (provider: LlmProvider, what: string, code: number | null, output: string) =>
    (code === 0 ? console.info : console.error)(`[llm-service] ${provider.id} ${what} ended (exit ${code}):\n${output.trim() || '(no output)'}`);

  // The unit's ActiveState (`activating`, `active`, `inactive`, `failed`, ...), read without privileges; null without
  // a unit, or when systemctl cannot tell.
  async function unitState(provider: LlmProvider): Promise<string | null> {
    if (provider.unit === undefined) return null;
    try {
      const { code, output } = await run(['/usr/bin/systemctl', 'show', '-p', 'ActiveState', '--value', provider.unit], unitTimeoutMs, new AbortController().signal);
      return code === 0 && output.trim() !== '' ? output.trim() : null;
    } catch (error) {
      console.error(`[llm-service] reading the state of ${provider.unit} failed:`, error);
      return null;
    }
  }

  // Why Studio must not lose its memory now, or null. A Studio we cannot ask, or a job whose status is not one we
  // know has ended, counts as busy.
  async function studioBusy(): Promise<string | null> {
    const jobs = await studio.jobs().catch((error: unknown) => {
      console.error('[llm-service] reading Studio jobs failed:', error);
      return null;
    });
    if (jobs === null) return 'Studio did not answer, so its memory cannot be released';
    const busy = jobs.filter((job) => !ended.has(job.status));
    if (busy.length === 0) return null;
    const named = busy
      .slice(0, 3)
      .map((job) => `"${job.title.replace(/ · sf-[0-9a-f]+$/, '') || job.id}" (${job.status || 'status unknown'})`)
      .join(', ');
    return `Studio is busy with ${named}${busy.length > 3 ? ` and ${busy.length - 3} more` : ''}: start the LLM once Studio is idle`;
  }

  function follow(provider: Controlled, current: () => boolean): void {
    const timeoutMs = (provider.startTimeoutSec ?? defaultStartTimeoutSec) * 1000;
    const deadline = clock.now() + timeoutMs;
    const killer = new AbortController();
    starts.set(provider.id, killer);
    follows.set(provider.id, current);
    let failure: string | null = null;
    run(provider.start, timeoutMs, killer.signal).then(
      ({ code, timedOut, output }) => {
        logResult(provider, 'start', code, output);
        if (code !== 0 && !killer.signal.aborted) {
          failure = timedOut ? `The start command did not finish in ${minutes(timeoutMs)}` : `The start command failed (exit ${code ?? 'killed'})`;
        }
      },
      (error: unknown) => {
        console.error(`[llm-service] ${provider.id} start could not run:`, error);
        failure = 'The start command could not be run (see the server log)';
      },
    );
    void (async () => {
      try {
        while (current()) {
          if (await reachable(provider)) {
            if (current()) set(provider.id, 'running');
            return;
          }
          // Our command is only systemctl waiting: past the deadline it goes, but while systemd still starts the
          // unit, the service is loading.
          const late = clock.now() >= deadline;
          if (late) killer.abort();
          if ((await unitState(provider)) !== 'activating' && (failure !== null || late)) {
            if (current()) set(provider.id, 'failed', failure ?? `${provider.label} did not answer within ${minutes(timeoutMs)}`);
            return;
          }
          await clock.sleep(pollMs);
        }
      } finally {
        if (follows.get(provider.id) === current) follows.delete(provider.id);
      }
    })().catch((error: unknown) => console.error(`[llm-service] following ${provider.id} start failed:`, error));
  }

  async function finishStop(provider: Controlled, current: () => boolean): Promise<void> {
    const result = await run(provider.stop, stopTimeoutMs, new AbortController().signal).catch((error: unknown) => {
      console.error(`[llm-service] ${provider.id} stop could not run:`, error);
      return null;
    });
    if (result !== null) logResult(provider, 'stop', result.code, result.output);
    if (!current()) return;
    if (result === null) return void set(provider.id, 'failed', 'The stop command could not be run (see the server log)');
    if (result.timedOut) return void set(provider.id, 'failed', `The stop command did not finish in ${minutes(stopTimeoutMs)}`);
    if (result.code !== 0) return void set(provider.id, 'failed', `The stop command failed (exit ${result.code ?? 'killed'})`);
    const still = await reachable(provider);
    if (current()) set(provider.id, still ? 'failed' : 'stopped', still ? `${provider.label} still answers after the stop command` : undefined);
  }

  return {
    async view(provider, answers) {
      const one = controlled(provider.id);
      if (one === undefined) return undefined;
      const before = states.get(one.id);
      const { state, error } = stateOf(one.id);
      // A stop, or a start being followed, moves on by itself.
      if (state === 'stopping' || (state === 'starting' && follows.get(one.id)?.() === true)) return stateOf(one.id);
      const unit = await unitState(one);
      if (states.get(one.id) !== before) return stateOf(one.id);
      // Started, stopped or ended outside our UI, or came up after its start failed: the last error stays until the
      // next start or stop.
      // One that answers runs, though systemd may finish starting its unit a moment later.
      if (answers) {
        if (state !== 'running') set(one.id, 'running', error);
      } else if (unit === 'activating') {
        if (state !== 'starting') set(one.id, 'starting');
      } else if (state === 'running') {
        set(one.id, 'stopped', error);
      } else if (state === 'starting') {
        set(one.id, 'failed', `${one.label} stopped loading without answering${unit === null ? '' : ` (its unit is ${unit})`}`);
      }
      return stateOf(one.id);
    },

    start: (id) =>
      serial(id, async () => {
        const provider = controlled(id);
        if (provider === undefined) return refuse(404, 'This LLM is not started from here');
        const { state } = stateOf(id);
        if (state === 'starting') return ok(id);
        if (state === 'stopping') return refuse(409, `${provider.label} is stopping; start it once it has stopped`);
        // Still loading (a start from before our restart, or from outside): starting it again would restart it.
        if ((await unitState(provider)) === 'activating') {
          set(id, 'starting');
          return ok(id);
        }
        if (await reachable(provider)) {
          if (stateOf(id).state !== 'running') set(id, 'running');
          return ok(id, 200);
        }
        checking.add(id);
        try {
          const ours = await runs.studioActivity();
          if (ours !== null) return refuse(409, `${ours}: start the LLM once it has finished`);
          const busy = await studioBusy();
          if (busy !== null) return refuse(409, busy);
          const released = await studio.releaseMemory().catch((error: unknown) => {
            console.error('[llm-service] releasing Studio memory failed:', error);
            return null;
          });
          if (released === null || !released.ok) {
            if (released !== null) console.error(`[llm-service] Studio refused the release: ${released.error}`);
            return refuse(502, "Studio's idle memory could not be released, so the LLM was not started");
          }
          const current = begin(id);
          set(id, 'starting');
          follow(provider, current);
          return ok(id);
        } finally {
          checking.delete(id);
        }
      }),

    stop: (id, force) =>
      serial(id, async () => {
        const provider = controlled(id);
        if (provider === undefined) return refuse(404, 'This LLM is not stopped from here');
        if (stateOf(id).state === 'stopping') return ok(id);
        // systemd keeps starting the unit whatever we run: a stop now would be undone, or leave a half-loaded model.
        if (provider.unit !== undefined && (stateOf(id).state === 'starting' || (await unitState(provider)) === 'activating')) {
          return refuse(409, `${provider.label} is still loading; wait for it to finish, then stop it`);
        }
        const inFlight = runs.llmRuns(id);
        if (inFlight > 0 && !force) {
          const what = inFlight === 1 ? 'An LLM node is writing an answer' : `${inFlight} LLM nodes are writing answers`;
          return refuse(409, `${what} with ${provider.label}: stopping it cuts ${inFlight === 1 ? 'it' : 'them'} off`, inFlight);
        }
        if (inFlight > 0) runs.cancelLlm(id);
        const current = begin(id);
        set(id, 'stopping');
        void finishStop(provider, current).catch((error: unknown) => console.error(`[llm-service] stopping ${id} failed:`, error));
        return ok(id);
      }),

    async loading() {
      for (const provider of controlledList) {
        if (checking.has(provider.id) || stateOf(provider.id).state === 'starting' || (await unitState(provider)) === 'activating') {
          return `${provider.label} is loading into memory, so Studio cannot run now: wait until it has loaded, then stop it to free the memory`;
        }
      }
      return null;
    },
  };
}
