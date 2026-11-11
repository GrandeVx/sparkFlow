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
  // The service's state, brought in line with whether the provider answers now; undefined for a provider the server
  // does not start and stop.
  view(provider: LlmProvider, reachable: boolean): LlmService | undefined;
  start(id: string): Promise<ServiceResult>;
  // `force`: our LLM runs on it are cancelled first; without it, they make the stop refused.
  stop(id: string, force: boolean): Promise<ServiceResult>;
};

type Options = {
  providers: readonly LlmProvider[];
  reachable(provider: LlmProvider): Promise<boolean>;
  studio: Pick<StudioClient, 'jobs' | 'releaseMemory'>;
  runs: { llmRuns(providerId: string): number; cancelLlm(providerId: string): void };
  run: CommandRunner;
  clock?: { now(): number; sleep(ms: number): Promise<void> };
  pollMs?: number;
};

const defaultStartTimeoutSec = 15 * 60;
const stopTimeoutMs = 5 * 60_000;
const minutes = (ms: number) => `${Math.round(ms / 60_000)} min`;
const realClock = { now: () => Date.now(), sleep: (ms: number) => sleep(ms) };

// Starts and stops the providers that carry `start` and `stop` commands. The commands come from the config file
// only; a request names the provider and nothing else. A start returns at once: the service is `starting` until it
// answers, `failed` when its command fails or it does not answer in time. Our process keeps no record across a
// restart: a provider is `stopped` until it is seen answering, then `running`.
export function llmServices({ providers, reachable, studio, runs, run, clock = realClock, pollMs = 5000 }: Options): LlmServices {
  const states = new Map<string, LlmService>();
  // Bumped by every start and stop, so the follower of an older one stops writing.
  const epochs = new Map<string, number>();
  // Kills the running start command when a stop overtakes it.
  const starts = new Map<string, AbortController>();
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

  const controlled = (id: string) => {
    const provider = providers.find((one) => one.id === id);
    return provider?.start !== undefined && provider.stop !== undefined ? { ...provider, start: provider.start, stop: provider.stop } : undefined;
  };

  const logResult = (provider: LlmProvider, what: string, code: number | null, output: string) =>
    (code === 0 ? console.info : console.error)(`[llm-service] ${provider.id} ${what} ended (exit ${code}):\n${output.trim() || '(no output)'}`);

  // Why Studio must not lose its memory now, or null. A Studio we cannot ask counts as busy: we cannot tell.
  async function studioBusy(): Promise<string | null> {
    const jobs = await studio.jobs().catch((error: unknown) => {
      console.error('[llm-service] reading Studio jobs failed:', error);
      return null;
    });
    if (jobs === null) return 'Studio did not answer, so its memory cannot be released';
    const running = jobs.filter((job) => job.status === 'running');
    const queued = jobs.filter((job) => job.status === 'queued');
    if (running.length + queued.length === 0) return null;
    const named = (list: typeof jobs) => list.map((job) => `"${job.title.replace(/ · sf-[0-9a-f]+$/, '') || job.id}"`).join(', ');
    const parts = [
      running.length > 0 ? `is running ${named(running)}` : null,
      queued.length > 0 ? `has ${queued.length} queued (${named(queued.slice(0, 3))}${queued.length > 3 ? ', …' : ''})` : null,
    ].filter((part) => part !== null);
    return `Studio ${parts.join(' and ')}: start the LLM once Studio is idle`;
  }

  function follow(provider: LlmProvider & { start: string[] }, current: () => boolean): void {
    const timeoutMs = (provider.startTimeoutSec ?? defaultStartTimeoutSec) * 1000;
    const deadline = clock.now() + timeoutMs;
    const killer = new AbortController();
    starts.set(provider.id, killer);
    let failed = false;
    run(provider.start, timeoutMs, killer.signal).then(
      ({ code, timedOut, output }) => {
        logResult(provider, 'start', code, output);
        if (code === 0 || !current() || stateOf(provider.id).state !== 'starting') return;
        failed = true;
        set(provider.id, 'failed', timedOut ? `The start command did not finish in ${minutes(timeoutMs)}` : `The start command failed (exit ${code ?? 'killed'})`);
      },
      (error: unknown) => {
        console.error(`[llm-service] ${provider.id} start could not run:`, error);
        if (!current()) return;
        failed = true;
        set(provider.id, 'failed', 'The start command could not be run (see the server log)');
      },
    );
    void (async () => {
      while (current() && !failed) {
        if (await reachable(provider)) {
          if (current() && !failed) set(provider.id, 'running');
          return;
        }
        if (clock.now() >= deadline) {
          if (current() && !failed) set(provider.id, 'failed', `${provider.label} did not answer within ${minutes(timeoutMs)}`);
          killer.abort();
          return;
        }
        await clock.sleep(pollMs);
      }
    })().catch((error: unknown) => console.error(`[llm-service] following ${provider.id} start failed:`, error));
  }

  async function finishStop(provider: LlmProvider & { stop: string[] }, current: () => boolean): Promise<void> {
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
    view(provider, answers) {
      if (controlled(provider.id) === undefined) return undefined;
      const { state, error } = stateOf(provider.id);
      // Started or stopped outside our UI, ended by itself, or came up after its start failed: the last error stays
      // until the next start or stop.
      if (answers && (state === 'stopped' || state === 'failed')) set(provider.id, 'running', error);
      if (!answers && state === 'running') set(provider.id, 'stopped', error);
      return stateOf(provider.id);
    },

    start: (id) =>
      serial(id, async () => {
        const provider = controlled(id);
        if (provider === undefined) return refuse(404, 'This LLM is not started from here');
        const { state } = stateOf(id);
        if (state === 'starting') return ok(id);
        if (state === 'stopping') return refuse(409, `${provider.label} is stopping; start it once it has stopped`);
        if (await reachable(provider)) {
          if (stateOf(id).state !== 'running') set(id, 'running');
          return ok(id, 200);
        }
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
      }),

    stop: (id, force) =>
      serial(id, async () => {
        const provider = controlled(id);
        if (provider === undefined) return refuse(404, 'This LLM is not stopped from here');
        if (stateOf(id).state === 'stopping') return ok(id);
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
  };
}
