import {
  buildRequest,
  resolveInputs,
  type FlowNode,
  type InputProblem,
  type PendingJob,
  type Submitting,
} from '@spark-flow/core';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { FlowStore } from '../flows/store';
import type { StudioClient } from '../studio-client';
import { ageMs, finished, generation, knownStatuses, nodeIn, now, withNode } from './results';

export type RunnerResult = {
  status: ContentfulStatusCode;
  body: { job: string } | { error: string; problems?: InputProblem[] };
};

export type Runner = {
  run(flowId: string, nodeId: string): Promise<RunnerResult>;
  cancel(flowId: string, nodeId: string): Promise<RunnerResult>;
  // Picks up every pendingJob and submitting marker in the stored flows; call once on start.
  reattach(): Promise<void>;
  // Cancels the Studio jobs of nodes a save or a delete removed.
  release(nodes: readonly FlowNode[]): Promise<void>;
};

type RunnerOptions = {
  store: FlowStore;
  studio: StudioClient;
  pollMs?: number;
  // A job without a result after this long is recorded as an error.
  maxPendingMs?: number;
  seed?: () => number;
  token?: () => string;
  // Stops following jobs once aborted (tests; a server shutting down).
  signal?: AbortSignal;
};

const fail = (status: ContentfulStatusCode, error: string, problems?: InputProblem[]): RunnerResult => ({
  status,
  body: problems === undefined ? { error } : { error, problems },
});
const ours = (status: number): ContentfulStatusCode => (status >= 400 && status < 500 ? 400 : 502);
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

// A job goes through two records on its node. `submitting` is written before the post, with a token in the job's
// title: if the answer is lost (timeout, bad reply, our process dying), the title finds the job in Studio's list.
// `pendingJob` replaces it once the job's id is known, and is polled until Studio finishes the job.
export function createRunner({
  store,
  studio,
  pollMs = 1500,
  maxPendingMs = 24 * 60 * 60 * 1000,
  seed = () => randomInt(2 ** 31),
  token = () => randomBytes(4).toString('hex'),
  signal,
}: RunnerOptions): Runner {
  // Job ids and submit tokens being followed, so each is followed once.
  const following = new Set<string>();

  const setNode = (flowId: string, nodeId: string, change: (node: FlowNode) => FlowNode) =>
    store.update(flowId, (flow) => withNode(flow, nodeId, change));

  const cancelQuietly = (jobId: string, why: string) =>
    studio.cancel(jobId).then(
      (result) => {
        if (!result.ok && result.status !== 404) console.error(`[runner] cancelling job ${jobId} (${why}): ${result.error}`);
      },
      (error: unknown) => console.error(`[runner] cancelling job ${jobId} (${why}) failed:`, error),
    );

  // Runs `task` once per key in the background.
  function once(key: string, task: () => Promise<void>): void {
    if (following.has(key)) return;
    following.add(key);
    void task()
      .catch((error: unknown) => console.error(`[runner] following ${key} failed:`, error))
      .finally(() => following.delete(key));
  }

  function track(flowId: string, nodeId: string, pending: PendingJob): void {
    once(pending.jobId, async () => {
      const logged = new Set<string>();
      for (let failing = false; signal?.aborted !== true; await sleep(pollMs)) {
        const job = await studio.job(pending.jobId).then(
          (found) => ({ found }),
          (error: unknown) => {
            if (!failing) console.error(`[runner] polling job ${pending.jobId} failed, retrying:`, error);
            return null;
          },
        );
        failing = job === null;
        const status = job?.found?.status;
        if (status !== undefined && !knownStatuses.has(status) && !logged.has(status)) {
          logged.add(status);
          console.error(`[runner] job ${pending.jobId} has a status we do not know: ${status}`);
        }
        const result =
          job?.found === null
            ? generation(pending.jobId, pending.request, 'error', [],
                `Studio no longer knows job ${pending.jobId}: it keeps jobs in memory only, so it was probably restarted`)
            : job === null
              ? null
              : finished(job.found, pending);
        const ended =
          result ??
          (ageMs(pending.submittedAt) > maxPendingMs
            ? generation(pending.jobId, pending.request, 'error', [], `No result from Studio for job ${pending.jobId} in ${maxPendingMs / 3_600_000} h`)
            : null);
        if (ended === null) continue;
        try {
          await setNode(flowId, nodeId, (node) =>
            node.pendingJob?.jobId === pending.jobId
              ? { ...node, pendingJob: undefined, generations: [...node.generations, ended] }
              : node,
          );
          return;
        } catch (error) {
          console.error(`[runner] recording job ${pending.jobId} failed, retrying:`, error);
        }
      }
    });
  }

  // Turns the marker into a pendingJob for `jobId`; cancels the job if the node is gone or the write fails.
  async function adopt(flowId: string, nodeId: string, marker: Submitting, jobId: string): Promise<'ok' | 'gone' | 'failed'> {
    const pending: PendingJob = { jobId, request: marker.request, submittedAt: marker.at };
    try {
      const saved = await setNode(flowId, nodeId, (node) =>
        node.submitting?.token === marker.token ? { ...node, submitting: undefined, pendingJob: pending } : node,
      );
      if (nodeIn(saved, nodeId)?.pendingJob?.jobId === jobId) {
        track(flowId, nodeId, pending);
        return 'ok';
      }
      await cancelQuietly(jobId, 'its node is gone');
      return 'gone';
    } catch (error) {
      console.error(`[runner] recording job ${jobId} failed, cancelling it:`, error);
      await cancelQuietly(jobId, 'it could not be recorded');
      await clearMarker(flowId, nodeId, marker).catch(() => undefined);
      return 'failed';
    }
  }

  const clearMarker = (flowId: string, nodeId: string, marker: Submitting) =>
    setNode(flowId, nodeId, (node) => (node.submitting?.token === marker.token ? { ...node, submitting: undefined } : node));

  // Settles a marker whose post had no clear answer: adopt the job Studio holds under its title, or clear it.
  function reconcile(flowId: string, nodeId: string, marker: Submitting): void {
    once(marker.token, async () => {
      for (let failing = false; signal?.aborted !== true; await sleep(pollMs)) {
        const jobs = await studio.jobs().catch((error: unknown) => {
          if (!failing) console.error(`[runner] reading Studio's jobs failed, retrying:`, error);
          return null;
        });
        failing = jobs === null;
        if (jobs !== null || ageMs(marker.at) > maxPendingMs) {
          const found = jobs?.find((job) => job.title === marker.title);
          await (found === undefined ? clearMarker(flowId, nodeId, marker) : adopt(flowId, nodeId, marker, found.id));
          return;
        }
      }
    });
  }

  async function start(flowId: string, nodeId: string): Promise<RunnerResult> {
    const flow = await store.get(flowId);
    const node = nodeIn(flow, nodeId);
    if (flow === null || node === undefined) return fail(404, 'No such flow or node');
    if (node.pendingJob !== undefined || node.submitting !== undefined) return fail(409, 'This node is already running');
    const caps = await studio.capabilities().catch((error: unknown) => {
      console.error('[runner] reading Studio capabilities failed:', error);
      return null;
    });
    if (caps === null) return fail(502, 'Studio is unreachable or answered unexpectedly');
    const { inputs, problems } = resolveInputs(flow, nodeId);
    if (problems.length > 0) return fail(400, problems.map((problem) => problem.reason).join('; '), problems);
    // A run without a seed of its own gets a fresh one, so each run is a new take.
    const own = node.params['seed'];
    const seeded = own === undefined || own === '' ? { ...node, params: { ...node.params, seed: seed() } } : node;
    const built = buildRequest(seeded, inputs, caps);
    if (!built.ok) return fail(400, built.errors.join('; '));

    // Claimed under the flow's lock: of two runs of one node, only one finds no marker.
    const mark = token();
    const marker: Submitting = { token: mark, title: `${node.name || node.type} · sf-${mark}`, request: built.request, at: now() };
    const claimed = await store.update(flowId, (current) => ({
      ...withNode(current, nodeId, (one) =>
        one.pendingJob === undefined && one.submitting === undefined ? { ...one, submitting: marker } : one,
      ),
      studioVersion: caps.state.version,
    }));
    if (nodeIn(claimed, nodeId)?.submitting?.token !== mark) return fail(409, 'This node is already running');

    const submitted = await studio.submit(built.request, marker.title).catch((error: unknown) => {
      console.error('[runner] submitting a job got no clear answer:', error);
      return null;
    });
    if (submitted === null || (!submitted.ok && submitted.status >= 500)) {
      reconcile(flowId, nodeId, marker);
      return fail(502, "Studio did not confirm the job; the server is checking Studio's queue");
    }
    if (!submitted.ok) {
      // Refused before it was queued: nothing runs in Studio.
      const refused = generation(randomUUID(), built.request, 'error', [], submitted.error);
      await setNode(flowId, nodeId, (one) =>
        one.submitting?.token === mark ? { ...one, submitting: undefined, generations: [...one.generations, refused] } : one,
      );
      return fail(ours(submitted.status), submitted.error);
    }
    const adopted = await adopt(flowId, nodeId, marker, submitted.id);
    if (adopted === 'gone') return fail(404, 'The node was removed while its job was submitted; the job was cancelled');
    if (adopted === 'failed') return fail(500, 'The job could not be recorded and was cancelled');
    return { status: 202, body: { job: submitted.id } };
  }

  return {
    run: (flowId, nodeId) =>
      start(flowId, nodeId).catch((error: unknown) => {
        console.error(`[runner] running ${flowId}/${nodeId} failed:`, error);
        return fail(500, errorText(error));
      }),

    async cancel(flowId, nodeId) {
      const node = nodeIn(await store.get(flowId), nodeId);
      const pending = node?.pendingJob;
      if (pending === undefined) {
        return fail(409, node?.submitting ? 'This node is still being submitted' : 'This node is not running');
      }
      // Whatever happened to the tracker, one now follows the job to its end.
      track(flowId, nodeId, pending);
      const result = await studio.cancel(pending.jobId).catch((error: unknown) => {
        console.error(`[runner] cancelling job ${pending.jobId} failed:`, error);
        return null;
      });
      if (result === null) return fail(502, 'Studio is unreachable');
      if (!result.ok) return fail(result.status === 404 ? 404 : ours(result.status), result.error);
      return { status: 202, body: { job: pending.jobId } };
    },

    async reattach() {
      for (const { id } of await store.list()) {
        for (const node of (await store.get(id))?.nodes ?? []) {
          if (node.pendingJob !== undefined) track(id, node.id, node.pendingJob);
          else if (node.submitting !== undefined) reconcile(id, node.id, node.submitting);
        }
      }
    },

    async release(nodes) {
      for (const node of nodes) {
        try {
          const title = node.submitting?.title;
          const jobId =
            node.pendingJob?.jobId ?? (title === undefined ? undefined : (await studio.jobs()).find((job) => job.title === title)?.id);
          if (jobId !== undefined) await cancelQuietly(jobId, 'its node was removed');
        } catch (error) {
          console.error(`[runner] releasing the job of node ${node.id} failed:`, error);
        }
      }
    },
  };
}
