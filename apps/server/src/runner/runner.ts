import {
  buildCompositionRequest,
  buildFrameRequest,
  buildLlmRequest,
  buildLtxRequest,
  buildRequest,
  buildTelaImageRequest,
  buildTelaRefineRequest,
  buildTelaVideoRequest,
  buildTrimRequest,
  composeBody,
  givesOnly,
  inputsHash,
  isTelaImageNode,
  isTelaVideoNode,
  limiter,
  lipSyncOn,
  ltxParamsSchema,
  resolveInputs,
  runFacts,
  runInputs,
  telaParamsSchema,
  timingOf,
  type Built,
  type Capabilities,
  type FactsContext,
  type ComposeBody,
  type DraftSession,
  type Flow,
  type FlowNode,
  type Generation,
  type InputProblem,
  type PendingJob,
  type Submitting,
  type TelaRefineBody,
  type VideoEngine,
  videoEngineOf,
  type LtxModels,
} from '@spark-flow/core';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { ComfyClient } from '../engines/comfy';
import type { TelaRunner } from '../engines/tela';
import type { FlowStore } from '../flows/store';
import type { LatentStore } from '../latents/store';
import type { LlmClient } from '../llm/client';
import { submitTimeout, type StudioClient } from '../studio-client';
import { activeChain, createChains } from './chain';
import { frameRuns, type FrameExtractor } from './frame';
import type { SoundCutter } from './lipSync';
import { ltxJobId, ltxRuns, type InputReader } from './ltx';
import type { Mixer, SoundRestorer } from './mix';
import { ownPaths, withStudioPaths } from './own';
import { trimRuns, type Trimmer } from './trim';
import { ageMs, finished, generation, inFlight, knownStatuses, nodeIn, now, withNode, withRun } from './results';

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
  // Tela Draft -> Refine actions.
  approveDraft(flowId: string, nodeId: string): Promise<{ status: ContentfulStatusCode; body: Flow | { error: string } }>;
  refineDraft(flowId: string, nodeId: string, body: TelaRefineBody): Promise<RunnerResult>;
  discardDraft(flowId: string, nodeId: string): Promise<{ status: 204 } | { status: ContentfulStatusCode; body: { error: string } }>;
  // Picks up every pendingJob, submitting marker and running chain in the stored flows; call once on start.
  reattach(): Promise<void>;
  // Cancels the Studio jobs of nodes a save or a delete removed.
  release(nodes: readonly FlowNode[]): Promise<void>;
  // Our runs on a service (an LLM's answers, an engine's clips), and cancelling them all (before it is stopped).
  runsOn(serviceId: string): number;
  cancelRunsOn(serviceId: string): void;
  // What of ours is in Studio or on its way there (a pending job, a submit, a running chain unless `chains` is false),
  // in words; null if none.
  studioActivity(chains?: boolean): Promise<string | null>;
};

type RunnerOptions = {
  store: FlowStore;
  studio: StudioClient;
  // Absent: LLM nodes do not run.
  llm?: LlmClient;
  // The video engines of ours (LTX-2.5); absent, a Video node runs on Studio only.
  comfy?: ComfyClient;
  // Native C++/CUDA Tela H3 runner and its x0 latent checkpoint store.
  tela?: TelaRunner;
  latents?: LatentStore;
  pollMs?: number;
  // A job without a result after this long is recorded as an error, and cancelled in Studio.
  maxPendingMs?: number;
  // A submit whose answer was lost is looked for in Studio's list until its marker is this old: Studio lists a job
  // only once it has checked it, which can take as long as the submit's timeout.
  lookupForMs?: number;
  seed?: () => number;
  token?: () => string;
  // Stops following jobs once aborted (tests; a server shutting down).
  signal?: AbortSignal;
  // Why Studio must not be given work now (an LLM is loading into memory, an engine is loaded), or null. Asked before
  // a Studio run is claimed and again once it is: a run on an engine counts from before its own check (below).
  studioBlocked?: () => Promise<string | null>;
  // Before each run on an engine of ours: why it must not be sent (Studio is busy, our runners have work in Studio,
  // Studio's idle memory could not be released), or null once Studio's memory is released (services/service.ts).
  clearForRun?: (engineId: string) => Promise<{ status: ContentfulStatusCode; error: string } | null>;
  // A run ComfyUI does not know yet is still on its way until it is this old (ltx.ts).
  ltxLookupForMs?: number;
  // An engine silent this long has its run given up (ltx.ts).
  ltxSilentForMs?: number;
  // Reads the pictures and sounds a run on an engine is given, to send them there (own.ts inputReader). Absent: a
  // run with any is refused.
  ltxInput?: InputReader;
  // Gives a clip driven by an audio that audio as it was (mix.ts createSoundRestorer). Absent: the clip keeps its own,
  // and its generation says so.
  ltxSound?: SoundRestorer;
  // Finds and cuts the silence at the start of a lip-synced run's audio (lipSync.ts soundCutter). Absent: none is cut.
  ltxCut?: SoundCutter;
  // The files an engine's run loads: its active model package's (packages/installer.ts). Absent, or undefined for the
  // engine: the uncensored build's.
  ltxModels?: (engineId: string) => Promise<LtxModels | undefined>;
  // What a flow is called in studioActivity's words: `The flow "Fox"` unless said otherwise (a library entry's).
  named?: (flow: Flow) => string;
  // Makes a Composition's sound once its export is done (mix.ts). Absent: such a run ends in an error. `discard`
  // removes a mix no node took.
  mix?: Mixer;
  discard?: (path: string) => Promise<void>;
  // Puts our own files (a mixed Composition) in Studio, by path (own.ts). Absent: they are sent as they are.
  toStudio?: (paths: readonly string[]) => Promise<ReadonlyMap<string, string>>;
  // Takes a Frame node's still (frame.ts). Absent: such a run ends in an error.
  frame?: FrameExtractor;
  // Cuts a Trim node's part (trim.ts). Absent: such a run ends in an error.
  trim?: Trimmer;
  // Called once a generation is written (the run statistics read them again).
  recorded?: () => void;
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
  comfy,
  tela,
  latents,
  pollMs = 1500,
  maxPendingMs = 24 * 60 * 60 * 1000,
  lookupForMs = submitTimeout + 30_000,
  seed = () => randomInt(2 ** 31),
  token = () => randomBytes(4).toString('hex'),
  signal,
  studioBlocked = async () => null,
  clearForRun = async () => null,
  ltxLookupForMs,
  ltxSilentForMs,
  ltxInput = async () => Promise.reject(new Error('No input reader is configured on the server')),
  ltxSound = async () => Promise.reject(new Error('No audio tools are configured on the server')),
  ltxCut,
  ltxModels,
  named = (flow) => `The flow "${flow.name}"`,
  mix,
  discard = async () => undefined,
  toStudio = async () => new Map(),
  frame,
  trim,
  recorded = () => undefined,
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

  // The sizes of Studio's named presets, as last read: a clip's facts name its size.
  let presets: FactsContext['presets'];

  // Writes the generation that ended `pending`, retrying until the write succeeds. It is given its facts (an
  // upscale's clip read from the run in this flow that made it) and, if it has none, a timing from `pending`.
  async function record(flowId: string, nodeId: string, pending: PendingJob, ended: Generation): Promise<void> {
    const hashed = pending.inputsHash === undefined ? ended : { ...ended, inputsHash: pending.inputsHash };
    for (; signal?.aborted !== true; await sleep(pollMs)) {
      try {
        await store.update(flowId, (flow) => {
          const made = (path: string) => flow.nodes.flatMap((node) => node.generations).find((one) => one.assets.some((asset) => asset.type !== 'text' && asset.path === path));
          const clip = (path: string) => {
            const source = made(path);
            return source === undefined ? undefined : { ...runFacts(source.request, { presets }), ...source.facts };
          };
          const done = withRun(hashed, pending, runFacts(pending.request, { presets, clip }));
          return withNode(flow, nodeId, (node) =>
            node.pendingJob?.jobId === pending.jobId ? { ...node, pendingJob: undefined, generations: [...node.generations, done] } : node,
          );
        });
        recorded();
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
        if (result !== null && result.status === 'ok' && pending.request.mix !== undefined) return mixAfter(flowId, nodeId, pending, result);
        if (result !== null) return record(flowId, nodeId, pending, result);
        if (ageMs(pending.submittedAt) > maxPendingMs) {
          await cancelQuietly(pending.jobId, `no result in ${maxPendingMs / 3_600_000} h`);
          return record(flowId, nodeId, pending, generation(pending.jobId, pending.request, 'error', [],
            `No result from Studio for job ${pending.jobId} in ${maxPendingMs / 3_600_000} h; it was cancelled`));
        }
      }
    });
  }

  // Mixes being made, by job id: aborting one stops its ffmpeg.
  const mixes = new Map<string, AbortController>();

  // An export with a mix is done in Studio: its path is written on the pendingJob, so a restart mixes it again rather
  // than exporting again, then the mix is made. Its result, or why there is none, is the node's generation.
  async function mixAfter(flowId: string, nodeId: string, pending: PendingJob, exported: Generation): Promise<void> {
    const video = exported.assets.find((asset) => asset.type === 'video');
    if (video === undefined || video.type !== 'video') {
      return record(flowId, nodeId, pending, generation(pending.jobId, pending.request, 'error', [], "Studio's export left no video to mix"));
    }
    const mixing = { ...pending, mixing: video.path, ...(exported.timing === undefined ? {} : { exported: exported.timing }) };
    for (; signal?.aborted !== true; await sleep(pollMs)) {
      try {
        const saved = await setNode(flowId, nodeId, (node) => (node.pendingJob?.jobId === pending.jobId ? { ...node, pendingJob: mixing } : node));
        if (nodeIn(saved, nodeId)?.pendingJob?.jobId !== pending.jobId) return;
        return mixNow(flowId, nodeId, mixing);
      } catch (error) {
        console.error(`[runner] recording the export of job ${pending.jobId} failed, retrying:`, error);
      }
    }
  }

  // A server stopping leaves the pendingJob as it is: the next start makes the mix again. Nothing is made for a node
  // that no longer waits for this mix (cancelled after a restart, before this ran), and a mix made for one that moved
  // on meanwhile is removed.
  async function mixNow(flowId: string, nodeId: string, pending: PendingJob): Promise<void> {
    const { mixing: exported } = pending;
    const { mix: wanted } = pending.request;
    if (exported === undefined || wanted === undefined) return;
    const waiting = nodeIn(await store.get(flowId), nodeId)?.pendingJob;
    if (waiting?.jobId !== pending.jobId || waiting.mixing !== exported) return;
    const controller = new AbortController();
    mixes.set(pending.jobId, controller);
    const mixFrom = Date.now();
    const made = mix === undefined
      ? Promise.reject(new Error('No audio mixer is configured on the server'))
      : mix(exported, wanted, signal === undefined ? controller.signal : AbortSignal.any([controller.signal, signal]));
    const ended = await made.then(
      (path) => generation(pending.jobId, pending.request, 'ok', [{ type: 'video', path }]),
      (error: unknown) => {
        if (!controller.signal.aborted && signal?.aborted !== true) console.error(`[runner] mixing job ${pending.jobId} failed:`, error);
        return controller.signal.aborted
          ? generation(pending.jobId, pending.request, 'cancelled')
          : generation(pending.jobId, pending.request, 'error', [], errorText(error));
      },
    ).finally(() => mixes.delete(pending.jobId));
    if (signal?.aborted === true) return;
    // The export's render and wait as Studio measured them, and the mix after it.
    const { exported: part } = pending;
    const timing = timingOf({ queuedAt: pending.submittedAt, startedAt: part?.startedAt, finishedAt: ended.createdAt, waitMs: part?.waitMs, workMs: part?.runMs, postMs: Date.now() - mixFrom });
    await record(flowId, nodeId, pending, { ...ended, timing });
    const [file] = ended.assets.flatMap((asset) => (asset.type === 'video' ? [asset.path] : []));
    const taken = nodeIn(await store.get(flowId), nodeId)?.generations.some((one) => one.id === pending.jobId && one.assets.some((asset) => asset.type === 'video' && asset.path === file));
    if (file !== undefined && taken !== true) await discard(file).catch((error: unknown) => console.error(`[runner] removing ${file} failed:`, error));
  }

  // LLM requests being answered, by our job id, with their provider: aborting one cancels it.
  const asking = new Map<string, { controller: AbortController; provider: unknown }>();

  // Sends an LLM request and records its answer. After a restart (`resumed`) the request is sent again if the
  // provider answers, since it costs no Studio job; if it does not, the run is cleared without a record, as a run
  // refused for that reason is (a chain then runs the step again, and is told the provider is not running).
  function ask(flowId: string, nodeId: string, pending: PendingJob, resumed = false): void {
    once(pending.jobId, async () => {
      const provider = llm?.providers.find((one) => one.id === pending.request.params['provider']);
      if (resumed && llm !== undefined && provider !== undefined && !(await llm.reachable(provider))) {
        console.error(`[runner] ${provider.label} is not running: LLM request ${pending.jobId} was not sent again`);
        await setNode(flowId, nodeId, (node) =>
          node.pendingJob?.jobId === pending.jobId ? { ...node, pendingJob: undefined } : node,
        );
        return;
      }
      const controller = new AbortController();
      asking.set(pending.jobId, { controller, provider: pending.request.params['provider'] });
      const startedAt = now();
      const asked = llm === undefined
        ? Promise.reject(new Error('No LLM is configured on the server'))
        : llm.complete(pending.request, signal === undefined ? controller.signal : AbortSignal.any([controller.signal, signal]));
      const ended = await asked.then(
        ({ text, truncated }) => text === ''
          ? generation(pending.jobId, pending.request, 'error', [], truncated
            ? 'The LLM reached its length limit before it answered'
            : 'The LLM gave an empty answer')
          : { ...generation(pending.jobId, pending.request, 'ok', [{ type: 'text', text }]), ...(truncated ? { truncated: true as const } : {}) },
        (error: unknown) => controller.signal.aborted
          ? generation(pending.jobId, pending.request, 'cancelled')
          : generation(pending.jobId, pending.request, 'error', [], errorText(error)),
      ).finally(() => asking.delete(pending.jobId));
      const timing = timingOf({ queuedAt: pending.submittedAt, startedAt, finishedAt: ended.createdAt });
      if (signal?.aborted !== true) await record(flowId, nodeId, pending, { ...ended, timing });
    });
  }

  // Runs on an engine of ours (runner/ltx.ts).
  const ltx = comfy && ltxRuns({ comfy, input: ltxInput, restore: ltxSound, cut: ltxCut, models: ltxModels, record, once, pollMs, maxPendingMs, lookupForMs: ltxLookupForMs, silentForMs: ltxSilentForMs, signal });
  const followLtx = (flowId: string, nodeId: string, pending: PendingJob) =>
    ltx === undefined
      ? void record(flowId, nodeId, pending, generation(pending.jobId, pending.request, 'error', [], 'No video engine is configured on the server'))
      : ltx.follow(flowId, nodeId, pending);

  // Stills taken from clips (frame.ts).
  const frames = frameRuns({ extract: frame, record, once, signal });
  // Active Tela runs, by jobId: aborting cancels the child process.
  const telaRunning = new Map<string, AbortController>();

  function runTelaJob(
    flowId: string,
    nodeId: string,
    pending: PendingJob,
    opts: { saveX0Path?: string; resumeX0Path?: string; keepDraft?: boolean },
  ): void {
    once(pending.jobId, async () => {
      if (tela === undefined) {
        await record(flowId, nodeId, pending, generation(pending.jobId, pending.request, 'error', [], 'Tela engine is not configured on the server'));
        return;
      }
      const parsed = telaParamsSchema.safeParse(pending.request.params);
      if (!parsed.success) {
        await record(flowId, nodeId, pending, generation(pending.jobId, pending.request, 'error', [], 'Invalid Tela request parameters'));
        return;
      }
      const params = parsed.data;
      const controller = new AbortController();
      telaRunning.set(pending.jobId, controller);
      const startedAt = now();
      try {
        const result = await tela.render(pending.jobId, params, {
          ...(opts.saveX0Path === undefined ? {} : { saveX0Path: opts.saveX0Path }),
          ...(opts.resumeX0Path === undefined ? {} : { resumeX0Path: opts.resumeX0Path }),
          signal: signal === undefined ? controller.signal : AbortSignal.any([controller.signal, signal]),
        });
        if (signal?.aborted === true) return;
        const assetType = params.mode === 'image' ? 'image' : 'video';
        const gen: Generation = {
          ...generation(pending.jobId, pending.request, 'ok', [{ type: assetType, path: result.mediaPath }]),
          timing: timingOf({ queuedAt: pending.submittedAt, startedAt, finishedAt: now(), workMs: result.durationMs }),
          ...(params.refine !== undefined
            ? {
                refinedFrom: {
                  draftId: params.refine.draftId,
                  resumeT: params.refine.resumeT,
                  targetQuant: params.refine.targetQuant,
                  steps: Math.max(1, Math.round(params.refine.resumeT * params.steps)),
                },
              }
            : {}),
        };
        await record(flowId, nodeId, pending, gen);
        if (params.draft && params.draftId !== undefined) {
          await setNode(flowId, nodeId, (node) =>
            node.draftSession !== undefined && node.draftSession.id === params.draftId
              ? {
                  ...node,
                  draftSession: {
                    ...node.draftSession,
                    state: 'awaiting_approval',
                    previewClipPath: result.mediaPath,
                    latentBytes: result.latentBytes,
                  },
                }
              : node,
          );
        } else if (params.refine !== undefined && !opts.keepDraft) {
          await latents?.remove(params.refine.draftId).catch(() => undefined);
          await setNode(flowId, nodeId, (node) =>
            node.draftSession?.id === params.refine?.draftId ? { ...node, draftSession: undefined } : node,
          );
        } else if (params.refine !== undefined) {
          await setNode(flowId, nodeId, (node) =>
            node.draftSession !== undefined && node.draftSession.id === params.refine?.draftId
              ? { ...node, draftSession: { ...node.draftSession, state: 'awaiting_approval' } }
              : node,
          );
        }
      } catch (error) {
        if (signal?.aborted === true) return;
        const cancelled = controller.signal.aborted;
        if (!cancelled) console.error(`[runner] Tela job ${pending.jobId} failed:`, error);
        await record(
          flowId,
          nodeId,
          pending,
          cancelled
            ? generation(pending.jobId, pending.request, 'cancelled')
            : generation(pending.jobId, pending.request, 'error', [], errorText(error)),
        );
        if (params.draft && params.draftId !== undefined) {
          await latents?.remove(params.draftId).catch(() => undefined);
          await setNode(flowId, nodeId, (node) =>
            node.draftSession?.id === params.draftId ? { ...node, draftSession: undefined } : node,
          );
        } else if (params.refine !== undefined) {
          await setNode(flowId, nodeId, (node) =>
            node.draftSession !== undefined && node.draftSession.id === params.refine?.draftId
              ? { ...node, draftSession: { ...node.draftSession, state: 'awaiting_approval' } }
              : node,
          );
        }
      } finally {
        telaRunning.delete(pending.jobId);
      }
    });
  }

  // Parts cut from clips and sounds (trim.ts).
  const trims = trimRuns({ trim, record, once, signal });

  const resume = (flowId: string, nodeId: string, pending: PendingJob) => {
    if (pending.mixing !== undefined) once(pending.jobId, () => mixNow(flowId, nodeId, pending));
    else if (pending.request.target === 'llm') ask(flowId, nodeId, pending, true);
    else if (pending.request.target === 'frame') frames.follow(flowId, nodeId, pending);
    else if (pending.request.target === 'trim') trims.follow(flowId, nodeId, pending);
    else if (pending.request.target === 'ltx') followLtx(flowId, nodeId, pending);
    else if (pending.request.target === 'tela') {
      // A Tela process from before a server restart is gone; clear the stale pendingJob cleanly.
      void record(flowId, nodeId, pending, generation(pending.jobId, pending.request, 'cancelled'));
    } else track(flowId, nodeId, pending);
  };

  // Turns the marker into a pendingJob for `jobId`; cancels the job if the node is gone or the write fails.
  async function adopt(flowId: string, nodeId: string, marker: Submitting, jobId: string): Promise<'ok' | 'gone' | 'failed'> {
    const pending: PendingJob = {
      jobId,
      request: marker.request,
      submittedAt: marker.at,
      ...(marker.inputsHash === undefined ? {} : { inputsHash: marker.inputsHash }),
      ...(marker.chain === undefined ? {} : { chain: marker.chain }),
    };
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
        const found = jobs?.find((job) => job.title === marker.title);
        if (found !== undefined) {
          await adopt(flowId, nodeId, marker, found.id);
          return;
        }
        // Not listed: Studio may still be checking it, until the marker is older than a submit can take.
        const age = ageMs(marker.at);
        if ((jobs !== null && age > lookupForMs) || age > maxPendingMs) {
          await clearMarker(flowId, nodeId, marker);
          return;
        }
      }
    });
  }

  // A Composition node: Studio's export needs each clip's length and refuses a clip without sound, and the mix needs
  // each sound's length, so each is probed first, four at a time (each within the probe's short timeout: the node is
  // not marked as running yet), our own files as their copies in Studio (`copies`). One Studio cannot read carries
  // Studio's reason, which the adapter reports.
  const probing = limiter(4);
  async function buildComposition(flow: Flow, node: FlowNode, copies: ReadonlyMap<string, string>, caps: Capabilities) {
    const { edges } = resolveInputs(flow, node.id);
    const paths = [...new Set(edges.flatMap((edge) => edge.assets).flatMap((asset) => (asset.type === 'text' ? [] : [asset.path])))];
    const probes = await Promise.all(
      paths.map(async (path) => {
        const probe = await probing(() => studio.probe(copies.get(path) ?? path)).catch((error: unknown) => {
          console.error(`[runner] probing ${path} failed:`, error);
          return error instanceof Error ? error : new Error(String(error));
        });
        return [path, probe] as const;
      }),
    );
    return buildCompositionRequest(node, edges, Object.fromEntries(probes), caps);
  }

  // A Video node with Character or Place references: once the request is valid, Studio writes its prompt. Studio's
  // refusal is the node's to fix (400); Studio unreachable, or an answer we cannot read, is ours to report (502).
  async function composed(built: Built, body: ComposeBody | null): Promise<Built | RunnerResult> {
    if (!built.ok || body === null) return built;
    const answer = await studio.compose(body).catch((error: unknown) => {
      console.error('[runner] composing a prompt failed:', error);
      return null;
    });
    if (answer === null) return fail(502, 'Studio is unreachable or answered unexpectedly: it did not write the prompt for the references');
    if (!answer.ok) return fail(ours(answer.status), `Studio did not write the prompt for the references: ${answer.error}`);
    return { ok: true, request: { ...built.request, params: { ...built.request.params, prompt: answer.prompt } } };
  }

  // Studio writes no prompt either while it must not be given work.
  async function composeChecked(built: Built, body: ComposeBody | null): Promise<Built | RunnerResult> {
    if (!built.ok || body === null) return built;
    const blocked = await studioBlocked();
    return blocked === null ? composed(built, body) : fail(409, blocked);
  }

  const refusal = (problems: InputProblem[]) => fail(400, problems.map((problem) => problem.reason).join('; '), problems);

  // An LLM node: no Studio job and no Studio needed, unless it is shown pictures. Nothing is recorded when the LLM
  // does not answer: it is a service that is started on purpose, not a failed take.
  // Whether `node` may be claimed for a run, under the flow's lock: it is not running, and a single run (no
  // `chainId`) finds it in no running chain, a chain's step finds it in that chain, still running.
  const claimable = (flow: Flow, node: FlowNode, chainId: string | undefined) =>
    !inFlight(node) && activeChain(flow, node.id)?.id === chainId;
  const busy = (flow: Flow | null, nodeId: string) =>
    activeChain(flow, nodeId) === undefined
      ? fail(409, 'This node is already running')
      : fail(409, 'This node is part of a "Run from here" that is running; cancel it to run this node alone');

  async function startLlm(flow: Flow, nodeId: string, chainId: string | undefined): Promise<RunnerResult> {
    if (llm === undefined) return fail(503, 'No LLM is configured on the server');
    const { node, inputs, problems } = runInputs(flow, nodeId);
    if (node === undefined) return fail(404, 'No such flow or node');
    if (problems.length > 0) return refusal(problems);
    const built = buildLlmRequest(node, inputs, llm.providers);
    if (!built.ok) return fail(400, built.errors.join('; '));
    const provider = llm.providers.find((one) => one.id === built.request.params['provider']);
    if (provider === undefined) return fail(500, 'The LLM chosen is not configured');
    if (!(await llm.reachable(provider))) return fail(503, `${provider.label} is not running`);
    const pending: PendingJob = {
      jobId: `llm-${randomUUID()}`,
      request: built.request,
      submittedAt: now(),
      inputsHash: inputsHash(flow, nodeId),
      ...(chainId === undefined ? {} : { chain: chainId }),
    };
    const claimed = await store.update(flow.id, (current) =>
      withNode(current, nodeId, (one) => (claimable(current, one, chainId) ? { ...one, pendingJob: pending } : one)),
    );
    if (nodeIn(claimed, nodeId)?.pendingJob?.jobId !== pending.jobId) return busy(claimed, nodeId);
    ask(flow.id, nodeId, pending);
    return { status: 202, body: { job: pending.jobId } };
  }

  // A Video node on an engine of ours: no Studio job, but Studio must be idle and its idle memory released before each
  // run, as the engine loads its models on a run. The run counts as one on the engine before that check, so a Studio
  // run being claimed meanwhile sees it (studioBlocked), or is seen by it (studioActivity). It is recorded under the
  // prompt id we give ComfyUI before it is sent, so it is followed after a restart whatever happened to the answer.
  async function startLtx(flow: Flow, nodeId: string, chainId: string | undefined, engine: VideoEngine): Promise<RunnerResult> {
    if (comfy === undefined || ltx === undefined) return fail(503, 'No video engine is configured on the server');
    const { node, inputs, problems } = runInputs(flow, nodeId);
    if (node === undefined) return fail(404, 'No such flow or node');
    const { edges } = resolveInputs(flow, nodeId);
    const ports = edges.map((edge) => edge.port);
    const own = node.params['seed'];
    const seeded = own === undefined || own === '' ? { ...node, params: { ...node.params, seed: seed() } } : node;
    // The clip is as long as its audio, which Studio's ffprobe reads (it is always one of Studio's files).
    const sounds = edges.filter((edge) => edge.port === 'refAudios').flatMap((edge) => edge.assets.map((asset) => ({ asset, from: edge.from })));
    const [sound] = sounds;
    const audioSeconds =
      sounds.length !== 1 || sound === undefined || sound.asset.type === 'text'
        ? undefined
        : await studio.probe(sound.asset.path).then(
            (probe) => probe.duration ?? new Error(`Studio could not read the length of ${sound.from.name}'s sound`),
            (error: unknown) => new Error(`Studio could not read ${sound.from.name}'s sound: ${errorText(error)}`),
          );
    // Lip sync starts the clip on the first sound: the silence before it is cut from the audio sent.
    const lead =
      typeof audioSeconds !== 'number' || sound === undefined || sound.asset.type === 'text' || ltxCut === undefined || !lipSyncOn(seeded.params, true)
        ? 0
        : await ltxCut.lead(sound.asset.path, AbortSignal.any([AbortSignal.timeout(2 * 60_000), ...(signal ? [signal] : [])])).catch((error: unknown) => new Error(`${sound.from.name}'s sound could not be read: ${errorText(error)}`));
    if (lead instanceof Error) return fail(502, lead.message);
    const built = buildLtxRequest(seeded, inputs, engine, ports, audioSeconds, lead);
    // What LTX cannot use comes before what is missing upstream: it says what to change.
    if (!built.ok) return fail(400, built.errors.join('; '));
    if (problems.length > 0) return refusal(problems);
    if (!(await comfy.reachable(engine))) return fail(503, `${engine.label} is not running`);
    const sent = ltx.starting(engine.id);
    try {
      const refused = await clearForRun(engine.id);
      if (refused !== null) return fail(refused.status, refused.error);
      // Its pictures and sound go to the engine first: the workflow names them there.
      const names = await ltx.prepare(engine, ltxParamsSchema.parse(built.request.params)).catch((error: unknown) => {
        console.error(`[runner] sending the inputs to ${engine.label} failed:`, error);
        return new Error(errorText(error));
      });
      if (names instanceof Error) return fail(502, names.message);
      const pending: PendingJob = {
        jobId: ltxJobId(randomUUID()),
        request: built.request,
        submittedAt: now(),
        inputsHash: inputsHash(flow, nodeId),
        ...(chainId === undefined ? {} : { chain: chainId }),
      };
      const claimed = await store.update(flow.id, (current) =>
        withNode(current, nodeId, (one) => (claimable(current, one, chainId) ? { ...one, pendingJob: pending } : one)),
      );
      if (nodeIn(claimed, nodeId)?.pendingJob?.jobId !== pending.jobId) return busy(claimed, nodeId);
      const submitted = await ltx.submit(engine, pending, names).catch((error: unknown) => {
        console.error(`[runner] submitting to ${engine.label} got no clear answer:`, error);
        return null;
      });
      if (submitted && !submitted.ok) {
        await record(flow.id, nodeId, pending, generation(pending.jobId, pending.request, 'error', [], submitted.error));
        return fail(ours(submitted.status), submitted.error);
      }
      // Taken, or no clear answer: the follower finds the run in the engine's queue or history, or says it is not there.
      ltx.follow(flow.id, nodeId, pending);
      return { status: 202, body: { job: pending.jobId } };
    } finally {
      sent();
    }
  }

  // A Frame or Trim node: no Studio job, and an input with no generation yet is refused before anything is marked.
  // Its run is recorded under an id of ours, as an LLM's is.
  async function startOwn(flow: Flow, nodeId: string, chainId: string | undefined, kind: 'frame' | 'trim'): Promise<RunnerResult> {
    const { node, inputs, problems } = runInputs(flow, nodeId);
    if (node === undefined) return fail(404, 'No such flow or node');
    if (problems.length > 0) return refusal(problems);
    const built = kind === 'frame' ? buildFrameRequest(node, inputs) : buildTrimRequest(node, inputs);
    if (!built.ok) return fail(400, built.errors.join('; '));
    const pending: PendingJob = {
      jobId: `${kind}-${randomUUID()}`,
      request: built.request,
      submittedAt: now(),
      inputsHash: inputsHash(flow, nodeId),
      ...(chainId === undefined ? {} : { chain: chainId }),
    };
    const claimed = await store.update(flow.id, (current) =>
      withNode(current, nodeId, (one) => (claimable(current, one, chainId) ? { ...one, pendingJob: pending } : one)),
    );
    if (nodeIn(claimed, nodeId)?.pendingJob?.jobId !== pending.jobId) return busy(claimed, nodeId);
    (kind === 'frame' ? frames : trims).follow(flow.id, nodeId, pending);
    return { status: 202, body: { job: pending.jobId } };
  }

  // Native C++/CUDA Tela H3 run (Video Draft/Full or Image): releases Studio idle memory first, prepares x0 latent
  // checkpoint when in Draft mode, and runs the patched `h3` binary directly without ComfyUI.
  async function startTela(flow: Flow, nodeId: string, chainId: string | undefined): Promise<RunnerResult> {
    if (tela === undefined) return fail(503, 'Tela engine is not configured on the server');
    const { node, inputs, problems } = runInputs(flow, nodeId);
    if (node === undefined) return fail(404, 'No such flow or node');
    if (problems.length > 0) return refusal(problems);
    const own = node.params['seed'];
    const seeded = own === undefined || own === '' ? { ...node, params: { ...node.params, seed: seed() } } : node;
    const isVideo = seeded.type === 'video';
    const isDraft = isVideo && seeded.params['tela_mode'] !== 'full';
    const draftId = isDraft ? `draft-${randomBytes(6).toString('hex')}` : undefined;
    const built = isVideo ? buildTelaVideoRequest(seeded, inputs, draftId) : buildTelaImageRequest(seeded, inputs);
    if (!built.ok) return fail(400, built.errors.join('; '));
    const status = await tela.detect();
    if (!status.available) return fail(503, status.why ?? 'Tela engine is not available on this host');
    const refused = await clearForRun('tela-h3');
    if (refused !== null) return fail(refused.status, refused.error);

    let saveX0Path: string | undefined;
    let draftSession: DraftSession | undefined;
    if (isDraft && draftId !== undefined) {
      if (latents === undefined) return fail(503, 'Latent store is not configured on the server');
      const prep = await latents.prepare(draftId);
      if (!prep.ok) return fail(prep.status, prep.error);
      saveX0Path = prep.file;
      const parsed = telaParamsSchema.parse(built.request.params);
      const createdAt = now();
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      draftSession = {
        id: draftId,
        state: 'drafting',
        draftQuant: parsed.quant,
        seed: parsed.seed,
        width: parsed.width,
        height: parsed.height,
        frames: parsed.frames,
        shiftVideo: parsed.shiftVideo,
        shiftAudio: parsed.shiftAudio,
        audio: parsed.audio,
        prompt: parsed.prompt,
        latentBytes: 0,
        createdAt,
        expiresAt,
      };
    }

    const oldDraftId = node.draftSession?.id;
    const pending: PendingJob = {
      jobId: `tela-${randomUUID()}`,
      request: built.request,
      submittedAt: now(),
      inputsHash: inputsHash(flow, nodeId),
      ...(chainId === undefined ? {} : { chain: chainId }),
    };
    const claimed = await store.update(flow.id, (current) =>
      withNode(current, nodeId, (one) =>
        claimable(current, one, chainId)
          ? { ...one, pendingJob: pending, ...(draftSession === undefined ? {} : { draftSession }) }
          : one,
      ),
    );
    if (nodeIn(claimed, nodeId)?.pendingJob?.jobId !== pending.jobId) {
      if (draftId !== undefined) await latents?.remove(draftId).catch(() => undefined);
      return busy(claimed, nodeId);
    }
    if (oldDraftId !== undefined && oldDraftId !== draftId && isDraft) {
      await latents?.remove(oldDraftId).catch(() => undefined);
    }
    runTelaJob(flow.id, nodeId, pending, { ...(saveX0Path === undefined ? {} : { saveX0Path }) });
    return { status: 202, body: { job: pending.jobId } };
  }

  // `chainId`: the chain this run is a step of; without one, a node of a running chain is refused.
  async function start(flowId: string, nodeId: string, chainId?: string): Promise<RunnerResult> {
    const flow = await store.get(flowId);
    const stored = nodeIn(flow, nodeId);
    if (flow === null || stored === undefined) return fail(404, 'No such flow or node');
    if (givesOnly(stored.type)) return fail(400, `A ${stored.type} node gives what it holds and does not run; "Run from here" runs what it feeds`);
    if (!claimable(flow, stored, chainId)) return busy(flow, nodeId);
    if (stored.type === 'llm') return startLlm(flow, nodeId, chainId);
    if (stored.type === 'frame' || stored.type === 'trim') return startOwn(flow, nodeId, chainId, stored.type);
    if ((stored.type === 'video' && isTelaVideoNode(stored.params)) || (stored.type === 'image' && isTelaImageNode(stored.params))) {
      return startTela(flow, nodeId, chainId);
    }
    const engine = stored.type === 'video' ? videoEngineOf(stored.params, comfy?.engines) : undefined;
    if (engine !== undefined) return startLtx(flow, nodeId, chainId, engine);
    const caps = await studio.capabilities().catch((error: unknown) => {
      console.error('[runner] reading Studio capabilities failed:', error);
      return null;
    });
    if (caps === null) return fail(502, 'Studio is unreachable or answered unexpectedly');
    presets = Object.fromEntries(Object.entries(caps.state.presets).map(([id, preset]) => [id, preset.size]));
    const { node = stored, inputs, problems } = runInputs(flow, nodeId, caps);
    if (problems.length > 0) return refusal(problems);
    // A run without a seed of its own gets a fresh one, so each run is a new take.
    const own = node.params['seed'];
    const seeded = own === undefined || own === '' ? { ...node, params: { ...node.params, seed: seed() } } : node;
    // Our own files go to Studio first: the request names their copies there.
    const copies = await toStudio(ownPaths(resolveInputs(flow, nodeId).edges)).catch((error: unknown) => {
      console.error('[runner] uploading our own files to Studio failed:', error);
      return new Error(`Our own file could not be sent to Studio: ${errorText(error)}`);
    });
    if (copies instanceof Error) return fail(502, copies.message);
    const made =
      node.type === 'composition'
        ? await buildComposition(flow, node, copies, caps)
        : await composeChecked(buildRequest(seeded, inputs, caps), composeBody(flow, nodeId, caps));
    if ('status' in made) return made;
    if (!made.ok) return fail(400, made.errors.join('; '));
    const built = { ...made, request: withStudioPaths(made.request, copies) };
    // Checked last, so as little time as possible passes before the claim.
    const blocked = await studioBlocked();
    if (blocked !== null) return fail(409, blocked);

    // Claimed under the flow's lock: of two runs of one node, only one finds no marker. Studio keeps 120 characters
    // of a take's title (app/voice.py, app/music.py checked()), so the name is cut short enough to keep the token.
    const mark = token();
    const marker: Submitting = {
      token: mark,
      title: `${(node.name || node.type).slice(0, 80)} · sf-${mark}`,
      request: built.request,
      at: now(),
      inputsHash: inputsHash(flow, nodeId, caps),
      ...(chainId === undefined ? {} : { chain: chainId }),
    };
    const claimed = await store.update(flowId, (current) => ({
      ...withNode(current, nodeId, (one) => (claimable(current, one, chainId) ? { ...one, submitting: marker } : one)),
      studioVersion: caps.state.version,
    }));
    if (nodeIn(claimed, nodeId)?.submitting?.token !== mark) return busy(claimed, nodeId);
    // Again now the marker is written: a run on an engine that began meanwhile either saw the marker or is seen here.
    const blockedNow = await studioBlocked();
    if (blockedNow !== null) {
      await clearMarker(flowId, nodeId, marker);
      return fail(409, blockedNow);
    }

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
      else asked.controller.abort();
      return { status: 202, body: { job: pending.jobId } };
    }
    if (pending.request.target === 'frame' || pending.request.target === 'trim') {
      if (!(pending.request.target === 'frame' ? frames : trims).stop(pending.jobId)) await record(flowId, nodeId, pending, generation(pending.jobId, pending.request, 'cancelled'));
      return { status: 202, body: { job: pending.jobId } };
    }
    if (pending.request.target === 'tela') {
      const running = telaRunning.get(pending.jobId);
      if (running === undefined) await record(flowId, nodeId, pending, generation(pending.jobId, pending.request, 'cancelled'));
      else running.abort();
      return { status: 202, body: { job: pending.jobId } };
    }
    if (pending.request.target === 'ltx') {
      // Followed first: a cancel ComfyUI confirms is recorded on the node; one it could not make leaves the run followed.
      followLtx(flowId, nodeId, pending);
      const failed = await ltx?.cancel(pending).then(
        () => null,
        (error: unknown) => {
          console.error(`[runner] cancelling ${pending.jobId} failed:`, error);
          return errorText(error);
        },
      );
      return typeof failed === 'string' ? fail(502, `The video engine did not cancel the run: ${failed}`) : { status: 202, body: { job: pending.jobId } };
    }
    if (pending.mixing !== undefined) {
      const mixing = mixes.get(pending.jobId);
      if (mixing === undefined) await record(flowId, nodeId, pending, generation(pending.jobId, pending.request, 'cancelled'));
      else mixing.abort();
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

  const chains = createChains({
    store,
    start: (flowId, nodeId, chainId) => guarded(`running ${flowId}/${nodeId}`, () => start(flowId, nodeId, chainId)),
    cancelNode,
    once,
    pollMs,
    signal,
  });

  return {
    run: (flowId, nodeId) => guarded(`running ${flowId}/${nodeId}`, () => start(flowId, nodeId)),

    runFrom: (flowId, nodeId) => guarded(`running from ${flowId}/${nodeId}`, () => chains.runFrom(flowId, nodeId)),

    cancel: (flowId, nodeId) =>
      guarded(`cancelling ${flowId}/${nodeId}`, async () => {
        const chain = activeChain(await store.get(flowId), nodeId);
        return chain === undefined ? cancelNode(flowId, nodeId) : chains.cancel(flowId, chain);
      }),

    async approveDraft(flowId, nodeId) {
      const flow = await store.get(flowId);
      const node = nodeIn(flow, nodeId);
      if (flow === null || node === undefined) return { status: 404, body: { error: 'No such flow or node' } };
      const draft = node.draftSession;
      if (draft === undefined) return { status: 404, body: { error: 'No active draft session on this node' } };
      if (draft.state === 'drafting' || draft.state === 'refining') {
        return { status: 409, body: { error: 'Cannot approve while a draft or refine run is in progress' } };
      }
      await latents?.remove(draft.id).catch(() => undefined);
      const updated = await store.update(flowId, (current) =>
        withNode(current, nodeId, (one) => ({ ...one, draftSession: undefined })),
      );
      return updated === null ? { status: 404, body: { error: 'No such flow' } } : { status: 200, body: updated };
    },

    refineDraft: (flowId, nodeId, body) =>
      guarded(`refining draft ${flowId}/${nodeId}`, async () => {
        if (tela === undefined || latents === undefined) return fail(503, 'Tela engine is not configured on the server');
        const flow = await store.get(flowId);
        const node = nodeIn(flow, nodeId);
        if (flow === null || node === undefined) return fail(404, 'No such flow or node');
        if (!claimable(flow, node, undefined)) return busy(flow, nodeId);
        const draft = node.draftSession;
        if (draft === undefined || draft.id !== body.draftId) return fail(404, 'No matching draft session on this node');
        if (draft.state !== 'awaiting_approval') return fail(409, `Draft is currently ${draft.state}`);
        const x0Path = latents.fileOf(draft.id);
        if (x0Path === null || (await latents.sizeOf(draft.id)) === 0) {
          await setNode(flowId, nodeId, (one) =>
            one.draftSession?.id === draft.id ? { ...one, draftSession: { ...one.draftSession, state: 'expired' } } : one,
          );
          return fail(410, 'Draft latent checkpoint is no longer on disk');
        }
        const status = await tela.detect();
        if (!status.available) return fail(503, status.why ?? 'Tela engine is not available on this host');
        const refused = await clearForRun('tela-h3');
        if (refused !== null) return fail(refused.status, refused.error);

        const request = buildTelaRefineRequest(draft, body);
        const pending: PendingJob = {
          jobId: `tela-refine-${randomUUID()}`,
          request,
          submittedAt: now(),
          inputsHash: inputsHash(flow, nodeId),
        };
        const claimed = await store.update(flow.id, (current) =>
          withNode(current, nodeId, (one) =>
            claimable(current, one, undefined) && one.draftSession?.id === draft.id
              ? { ...one, pendingJob: pending, draftSession: { ...one.draftSession, state: 'refining' } }
              : one,
          ),
        );
        if (nodeIn(claimed, nodeId)?.pendingJob?.jobId !== pending.jobId) return busy(claimed, nodeId);
        runTelaJob(flow.id, nodeId, pending, { resumeX0Path: x0Path, ...(body.keepDraft ? { keepDraft: true } : {}) });
        return { status: 202, body: { job: pending.jobId } };
      }),

    async discardDraft(flowId, nodeId) {
      const flow = await store.get(flowId);
      const node = nodeIn(flow, nodeId);
      if (flow === null || node === undefined) return { status: 404, body: { error: 'No such flow or node' } };
      const draft = node.draftSession;
      if (draft === undefined) return { status: 204 };
      if (draft.state === 'drafting' || draft.state === 'refining') {
        return { status: 409, body: { error: 'Cancel the active run before discarding the draft' } };
      }
      await latents?.remove(draft.id).catch(() => undefined);
      await store.update(flowId, (current) => withNode(current, nodeId, (one) => ({ ...one, draftSession: undefined })));
      return { status: 204 };
    },

    async reattach() {
      for (const { id } of await store.list()) {
        const flow = await store.get(id);
        for (const node of flow?.nodes ?? []) {
          if (node.pendingJob !== undefined) resume(id, node.id, node.pendingJob);
          else if (node.submitting !== undefined) reconcile(id, node.id, node.submitting);
        }
        if (flow?.chain?.status === 'running') chains.drive(id, flow.chain.id);
        if (flow !== null) chains.settle(flow);
      }
    },

    async release(nodes) {
      for (const node of nodes) {
        try {
          const title = node.submitting?.title;
          if (node.pendingJob?.request.target === 'llm') {
            asking.get(node.pendingJob.jobId)?.controller.abort();
            continue;
          }
          if (node.pendingJob?.request.target === 'frame' || node.pendingJob?.request.target === 'trim') {
            (node.pendingJob.request.target === 'frame' ? frames : trims).stop(node.pendingJob.jobId);
            continue;
          }
          if (node.pendingJob?.mixing !== undefined) {
            mixes.get(node.pendingJob.jobId)?.abort();
            continue;
          }
          if (node.pendingJob?.request.target === 'ltx') {
            await ltx?.cancel(node.pendingJob);
            continue;
          }
          if (node.pendingJob?.request.target === 'tela') {
            telaRunning.get(node.pendingJob.jobId)?.abort();
            if (node.draftSession !== undefined) await latents?.remove(node.draftSession.id).catch(() => undefined);
            continue;
          }
          if (node.draftSession !== undefined) {
            await latents?.remove(node.draftSession.id).catch(() => undefined);
          }
          const jobId =
            node.pendingJob?.jobId ?? (title === undefined ? undefined : (await studio.jobs()).find((job) => job.title === title)?.id);
          if (jobId !== undefined) await cancelQuietly(jobId, 'its node was removed');
        } catch (error) {
          console.error(`[runner] releasing the job of node ${node.id} failed:`, error);
        }
      }
    },

    runsOn: (serviceId) => [...asking.values()].filter((one) => one.provider === serviceId).length + (ltx?.runsOn(serviceId) ?? 0),

    cancelRunsOn(serviceId) {
      for (const one of asking.values()) if (one.provider === serviceId) one.controller.abort();
      ltx?.cancelOn(serviceId);
    },

    async studioActivity(chains = true) {
      for (const { id } of await store.list()) {
        const flow = await store.get(id);
        const studioRun = flow?.nodes.some(
          (node) => node.submitting !== undefined || (node.pendingJob !== undefined && !['llm', 'ltx', 'tela', 'frame', 'trim'].includes(node.pendingJob.request.target ?? '') && node.pendingJob.mixing === undefined),
        );
        if (flow && (studioRun || (chains && flow.chain?.status === 'running'))) {
          return `${named(flow)} has ${studioRun ? 'a run in Studio' : 'a "Run from here" in progress'}`;
        }
      }
      return null;
    },
  };
}
