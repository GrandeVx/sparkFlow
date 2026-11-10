import {
  buildLlmRequest,
  buildRequest,
  inputsHash,
  runInputs,
  type Flow,
  type FlowNode,
  type Generation,
  type InputProblem,
  type PendingJob,
  type Submitting,
} from '@spark-flow/core';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { FlowStore } from '../flows/store';
import type { LlmClient } from '../llm/client';
import type { StudioClient } from '../studio-client';
import { activeChain, createChains } from './chain';
import { ageMs, finished, generation, inFlight, knownStatuses, nodeIn, now, withNode } from './results';

export type RunnerResult = {
  status: ContentfulStatusCode;
  body: { job: string } | { chain: string; nodes: string[] } | { error: string; problems?: InputProblem[] };
};

export type Runner = {
  run(flowId: string, nodeId: string): Promise<RunnerResult>;
  // Runs the node and then every node downstream of it (see chain.ts).
  runFrom(flowId: string, nodeId: string): Promise<RunnerResult>;
  // Cancels the node's run; for a node of a running chain, the chain.
  cancel(flowId: string, nodeId: string): Promise<RunnerResult>;
  // Picks up every pendingJob, submitting marker and running chain in the stored flows; call once on start.
  reattach(): Promise<void>;
  // Cancels the Studio jobs of nodes a save or a delete removed.
  release(nodes: readonly FlowNode[]): Promise<void>;
};

type RunnerOptions = {
  store: FlowStore;
  studio: StudioClient;
  // Absent: LLM nodes do not run.
  llm?: LlmClient;
  pollMs?: number;
  // A job without a result after this long is recorded as an error, and cancelled in Studio.
  maxPendingMs?: number;
  // A submit whose answer was lost and whose job is not in Studio's list is looked for once more after this long:
  // Studio may still have been checking it.
  secondLookupMs?: number;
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
  llm,
  pollMs = 1500,
  maxPendingMs = 24 * 60 * 60 * 1000,
  secondLookupMs = 30_000,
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

  // Writes the generation that ended `pending`, retrying until the write succeeds.
  async function record(flowId: string, nodeId: string, pending: PendingJob, ended: Generation): Promise<void> {
    const made = pending.inputsHash === undefined ? ended : { ...ended, inputsHash: pending.inputsHash };
    for (; signal?.aborted !== true; await sleep(pollMs)) {
      try {
        await setNode(flowId, nodeId, (node) =>
          node.pendingJob?.jobId === pending.jobId
            ? { ...node, pendingJob: undefined, generations: [...node.generations, made] }
            : node,
        );
        return;
      } catch (error) {
        console.error(`[runner] recording job ${pending.jobId} failed, retrying:`, error);
      }
    }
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
        if (result !== null) return record(flowId, nodeId, pending, result);
        if (ageMs(pending.submittedAt) > maxPendingMs) {
          await cancelQuietly(pending.jobId, `no result in ${maxPendingMs / 3_600_000} h`);
          return record(flowId, nodeId, pending, generation(pending.jobId, pending.request, 'error', [],
            `No result from Studio for job ${pending.jobId} in ${maxPendingMs / 3_600_000} h; it was cancelled`));
        }
      }
    });
  }

  // LLM requests being answered, by our job id: aborting one cancels it.
  const asking = new Map<string, AbortController>();

  // Sends an LLM request and records its answer. After a restart the request is sent again: it costs no Studio job.
  function ask(flowId: string, nodeId: string, pending: PendingJob): void {
    once(pending.jobId, async () => {
      const controller = new AbortController();
      asking.set(pending.jobId, controller);
      const asked = llm === undefined
        ? Promise.reject(new Error('No LLM is configured on the server'))
        : llm.complete(pending.request, signal === undefined ? controller.signal : AbortSignal.any([controller.signal, signal]));
      const ended = await asked.then(
        (text) => text === ''
          ? generation(pending.jobId, pending.request, 'error', [], 'The LLM gave an empty answer')
          : generation(pending.jobId, pending.request, 'ok', [{ type: 'text', text }]),
        (error: unknown) => controller.signal.aborted
          ? generation(pending.jobId, pending.request, 'cancelled')
          : generation(pending.jobId, pending.request, 'error', [], errorText(error)),
      ).finally(() => asking.delete(pending.jobId));
      if (signal?.aborted !== true) await record(flowId, nodeId, pending, ended);
    });
  }

  const follow = (flowId: string, nodeId: string, pending: PendingJob) =>
    (pending.request.target === 'llm' ? ask : track)(flowId, nodeId, pending);

  // Turns the marker into a pendingJob for `jobId`; cancels the job if the node is gone or the write fails.
  async function adopt(flowId: string, nodeId: string, marker: Submitting, jobId: string): Promise<'ok' | 'gone' | 'failed'> {
    const pending: PendingJob = { jobId, request: marker.request, submittedAt: marker.at, inputsHash: marker.inputsHash };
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
      for (let failing = false, looked = false; signal?.aborted !== true; await sleep(pollMs)) {
        const jobs = await studio.jobs().catch((error: unknown) => {
          if (!failing) console.error(`[runner] reading Studio's jobs failed, retrying:`, error);
          return null;
        });
        failing = jobs === null;
        const gaveUp = ageMs(marker.at) > maxPendingMs;
        if (jobs !== null || gaveUp) {
          const found = jobs?.find((job) => job.title === marker.title);
          if (found === undefined && !looked && !gaveUp) {
            looked = true;
            await sleep(secondLookupMs);
            continue;
          }
          await (found === undefined ? clearMarker(flowId, nodeId, marker) : adopt(flowId, nodeId, marker, found.id));
          return;
        }
      }
    });
  }

  const refusal = (problems: InputProblem[]) => fail(400, problems.map((problem) => problem.reason).join('; '), problems);

  // An LLM node: no Studio job and no Studio needed, unless it is shown pictures. Nothing is recorded when the LLM
  // does not answer: it is a service that is started on purpose, not a failed take.
  async function startLlm(flow: Flow, nodeId: string): Promise<RunnerResult> {
    if (llm === undefined) return fail(503, 'No LLM is configured on the server');
    const { node, inputs, problems } = runInputs(flow, nodeId);
    if (node === undefined) return fail(404, 'No such flow or node');
    if (problems.length > 0) return refusal(problems);
    const built = buildLlmRequest(node, inputs, llm.providers);
    if (!built.ok) return fail(400, built.errors.join('; '));
    const provider = llm.providers.find((one) => one.id === built.request.params['provider']);
    if (provider === undefined) return fail(500, 'The LLM chosen is not configured');
    if (!(await llm.reachable(provider))) return fail(503, `${provider.label} is not running`);
    const pending: PendingJob = { jobId: `llm-${randomUUID()}`, request: built.request, submittedAt: now(), inputsHash: inputsHash(flow, nodeId) };
    const claimed = await setNode(flow.id, nodeId, (one) => (inFlight(one) ? one : { ...one, pendingJob: pending }));
    if (nodeIn(claimed, nodeId)?.pendingJob?.jobId !== pending.jobId) return fail(409, 'This node is already running');
    ask(flow.id, nodeId, pending);
    return { status: 202, body: { job: pending.jobId } };
  }

  async function start(flowId: string, nodeId: string): Promise<RunnerResult> {
    const flow = await store.get(flowId);
    const stored = nodeIn(flow, nodeId);
    if (flow === null || stored === undefined) return fail(404, 'No such flow or node');
    if (inFlight(stored)) return fail(409, 'This node is already running');
    if (stored.type === 'llm') return startLlm(flow, nodeId);
    const caps = await studio.capabilities().catch((error: unknown) => {
      console.error('[runner] reading Studio capabilities failed:', error);
      return null;
    });
    if (caps === null) return fail(502, 'Studio is unreachable or answered unexpectedly');
    const { node = stored, inputs, problems } = runInputs(flow, nodeId);
    if (problems.length > 0) return refusal(problems);
    // A run without a seed of its own gets a fresh one, so each run is a new take.
    const own = node.params['seed'];
    const seeded = own === undefined || own === '' ? { ...node, params: { ...node.params, seed: seed() } } : node;
    const built = buildRequest(seeded, inputs, caps);
    if (!built.ok) return fail(400, built.errors.join('; '));

    // Claimed under the flow's lock: of two runs of one node, only one finds no marker. Studio keeps 120 characters
    // of a take's title (app/voice.py, app/music.py checked()), so the name is cut short enough to keep the token.
    const mark = token();
    const marker: Submitting = {
      token: mark,
      title: `${(node.name || node.type).slice(0, 80)} · sf-${mark}`,
      request: built.request,
      at: now(),
      inputsHash: inputsHash(flow, nodeId),
    };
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
      const refused = { ...generation(randomUUID(), built.request, 'error', [], submitted.error), inputsHash: marker.inputsHash };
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

  async function cancelNode(flowId: string, nodeId: string): Promise<RunnerResult> {
    const node = nodeIn(await store.get(flowId), nodeId);
    const pending = node?.pendingJob;
    if (pending === undefined) {
      return fail(409, node?.submitting ? 'This node is still being submitted' : 'This node is not running');
    }
    if (pending.request.target === 'llm') {
      const asked = asking.get(pending.jobId);
      if (asked === undefined) await record(flowId, nodeId, pending, generation(pending.jobId, pending.request, 'cancelled'));
      else asked.abort();
      return { status: 202, body: { job: pending.jobId } };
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
  }

  const guarded = (what: string, task: () => Promise<RunnerResult>) =>
    task().catch((error: unknown) => {
      console.error(`[runner] ${what} failed:`, error);
      return fail(500, errorText(error));
    });

  const chains = createChains({ store, start: (flowId, nodeId) => guarded(`running ${flowId}/${nodeId}`, () => start(flowId, nodeId)), cancelNode, once, pollMs, signal });

  return {
    run: (flowId, nodeId) =>
      guarded(`running ${flowId}/${nodeId}`, async () =>
        activeChain(await store.get(flowId), nodeId) === undefined
          ? start(flowId, nodeId)
          : fail(409, 'This node is part of a "Run from here" that is running; cancel it to run this node alone'),
      ),

    runFrom: (flowId, nodeId) => guarded(`running from ${flowId}/${nodeId}`, () => chains.runFrom(flowId, nodeId)),

    cancel: (flowId, nodeId) =>
      guarded(`cancelling ${flowId}/${nodeId}`, async () => {
        const chain = activeChain(await store.get(flowId), nodeId);
        return chain === undefined ? cancelNode(flowId, nodeId) : chains.cancel(flowId, chain);
      }),

    async reattach() {
      for (const { id } of await store.list()) {
        const flow = await store.get(id);
        for (const node of flow?.nodes ?? []) {
          if (node.pendingJob !== undefined) follow(id, node.id, node.pendingJob);
          else if (node.submitting !== undefined) reconcile(id, node.id, node.submitting);
        }
        if (flow?.chain?.status === 'running') chains.drive(id, flow.chain.id);
      }
    },

    async release(nodes) {
      for (const node of nodes) {
        try {
          const title = node.submitting?.title;
          if (node.pendingJob?.request.target === 'llm') {
            asking.get(node.pendingJob.jobId)?.abort();
            continue;
          }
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
