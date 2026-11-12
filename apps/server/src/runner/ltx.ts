import { ltxOutputNode, ltxParamsSchema, ltxWorkflow, type Generation, type PendingJob, type VideoEngine } from '@spark-flow/core';
import { setTimeout as sleep } from 'node:timers/promises';
import { comfySubmitTimeout, endedRun, type ComfyClient } from '../engines/comfy';
import { ageMs, generation } from './results';

// A run on an engine's ComfyUI is `ltx-<prompt id>`: we choose the prompt id, so the run is recorded before it is sent.
export const ltxJobId = (promptId: string) => `ltx-${promptId}`;
const promptIdOf = (jobId: string) => jobId.replace(/^ltx-/, '');

export type LtxRuns = {
  // Sends the run's workflow to the engine under the run's prompt id. Throws when the engine gives no clear answer.
  submit(engine: VideoEngine, pending: PendingJob): ReturnType<ComfyClient['submit']>;
  // Follows a run to its end (after a restart of our server too) and records its generation.
  follow(flowId: string, nodeId: string, pending: PendingJob): void;
  // Takes the run out of ComfyUI's queue or interrupts it, or stops saving its clip; once ComfyUI confirms, a
  // followed run is recorded as cancelled. Throws when ComfyUI could not cancel it: the run is still followed.
  cancel(pending: PendingJob): Promise<void>;
  // A run about to be sent to an engine, counted in runsOn from now until it is followed: call the returned function
  // once it is followed, or refused.
  starting(engineId: string): () => void;
  // The runs on an engine (being sent or followed), and cancelling those followed (before the engine is stopped).
  runsOn(engineId: string): number;
  cancelOn(engineId: string): void;
};

type Options = {
  comfy: ComfyClient;
  // Records the generation that ended `pending`, retrying until the write succeeds.
  record(flowId: string, nodeId: string, pending: PendingJob, ended: Generation): Promise<void>;
  // Runs a task once per key in the background.
  once(key: string, task: () => Promise<void>): void;
  pollMs: number;
  maxPendingMs: number;
  // A run ComfyUI does not know is still on its way this long after it was sent: a submit whose answer was lost may
  // reach ComfyUI as late as its timeout.
  lookupForMs?: number | undefined;
  // An engine that does not answer this long has stopped: its run is given up.
  silentForMs?: number | undefined;
  signal?: AbortSignal | undefined;
};

type Followed = { engine: VideoEngine; flowId: string; nodeId: string; pending: PendingJob };

// Polls the engine's queue and history until the run ends, then downloads its clip into our media folder. A run the
// engine no longer knows (stopped or restarted) is an error; one we cancelled is cancelled however it ends.
export function ltxRuns({ comfy, record, once, pollMs, maxPendingMs, lookupForMs = comfySubmitTimeout + 30_000, silentForMs = 3 * 60_000, signal }: Options): LtxRuns {
  // The runs being followed, by job id.
  const followed = new Map<string, Followed>();
  // Runs about to be sent, by a key of their own, with their engine's id.
  const sending = new Map<symbol, string>();
  // Runs ComfyUI confirmed it cancelled (or whose clip we stopped saving), and runs on an engine being stopped.
  const cancelled = new Set<string>();
  const cutOff = new Set<string>();
  // Clips being saved, by job id: aborting one stops it.
  const downloads = new Map<string, AbortController>();
  // A server shutting down leaves the run as it is: the next start follows it again.
  const stopping = () => signal?.aborted === true;
  const engineOf = (pending: PendingJob) => {
    const params = ltxParamsSchema.safeParse(pending.request.params);
    return params.success ? comfy.engines.find((one) => one.id === params.data.engine) : undefined;
  };
  const logged = (jobId: string) => (error: unknown) => console.error(`[runner] cancelling ${jobId} failed:`, error);

  async function ended(pending: PendingJob, engine: VideoEngine, outcome: Parameters<typeof endedRun>[0]): Promise<Generation> {
    const result = endedRun(outcome, ltxOutputNode, engine.label);
    const { jobId, request } = pending;
    if (cancelled.has(jobId)) return generation(jobId, request, 'cancelled');
    if (!result.ok) return generation(jobId, request, result.cancelled ? 'cancelled' : 'error', [], result.cancelled ? undefined : result.error);
    const controller = new AbortController();
    downloads.set(jobId, controller);
    return comfy.download(engine, result.file, signal === undefined ? controller.signal : AbortSignal.any([controller.signal, signal])).then(
      (path) => generation(jobId, request, 'ok', [{ type: 'video', path }]),
      (error: unknown) => {
        if (controller.signal.aborted) return generation(jobId, request, 'cancelled');
        console.error(`[runner] downloading the clip of ${jobId} failed:`, error);
        return generation(jobId, request, 'error', [], `The clip could not be saved: ${error instanceof Error ? error.message : String(error)}`);
      },
    ).finally(() => downloads.delete(jobId));
  }

  // A run we gave up on that ComfyUI may still hold, or receive late: cancelled now, and again until ComfyUI confirms
  // or `forMs` has passed (a cancel of a run ComfyUI does not hold does nothing).
  function cancelLate(engine: VideoEngine, jobId: string, forMs: number): void {
    once(`${jobId}:late`, async () => {
      for (const until = Date.now() + forMs; !stopping() && Date.now() <= until; await sleep(pollMs)) {
        if (await comfy.cancel(engine, promptIdOf(jobId)).catch(() => false)) return;
      }
    });
  }

  async function cancel(pending: PendingJob): Promise<void> {
    const { jobId, request } = pending;
    const engine = engineOf(pending);
    const download = downloads.get(jobId);
    // False: nothing to cancel, the run has ended and its follower records how.
    if (engine !== undefined && download === undefined && !(await comfy.cancel(engine, promptIdOf(jobId)))) return;
    download?.abort();
    // Not followed: no node waits for it (a removed one).
    const one = followed.get(jobId);
    if (one === undefined) return;
    cancelled.add(jobId);
    await record(one.flowId, one.nodeId, pending, generation(jobId, request, 'cancelled'));
  }

  return {
    submit: (engine, pending) =>
      comfy.submit(engine, ltxWorkflow(ltxParamsSchema.parse(pending.request.params), 'video/spark-flow'), promptIdOf(pending.jobId)),

    follow(flowId, nodeId, pending) {
      once(pending.jobId, async () => {
        const { jobId, request } = pending;
        const engine = engineOf(pending);
        if (engine === undefined) {
          return record(flowId, nodeId, pending, generation(jobId, request, 'error', [], 'The engine of this run is no longer configured on the server'));
        }
        followed.set(jobId, { engine, flowId, nodeId, pending });
        try {
          for (let silentSince: number | null = null; !stopping(); await sleep(pollMs)) {
            // Recorded by its cancel.
            if (cancelled.has(jobId)) return;
            const place = await comfy.where(engine, promptIdOf(jobId)).catch((error: unknown) => {
              if (silentSince === null) console.error(`[runner] polling ${jobId} on ${engine.label} failed, retrying:`, error);
              return null;
            });
            if (place === null) {
              silentSince ??= Date.now();
              // A stop of the engine cut it off on purpose.
              if (cutOff.has(jobId)) return record(flowId, nodeId, pending, generation(jobId, request, 'cancelled'));
              if (Date.now() - silentSince > silentForMs) {
                // Should ComfyUI come back with the run, it does not render it for nobody.
                cancelLate(engine, jobId, silentForMs);
                return record(flowId, nodeId, pending, generation(jobId, request, 'error', [], `${engine.label} stopped answering, so the run was given up`));
              }
              continue;
            }
            silentSince = null;
            if (place.state === 'done') {
              const made = await ended(pending, engine, place.entry);
              if (!stopping()) await record(flowId, nodeId, pending, made);
              return;
            }
            if (place.state === 'unknown') {
              if (cutOff.has(jobId)) return record(flowId, nodeId, pending, generation(jobId, request, 'cancelled'));
              // Its submit may still be on its way.
              if (ageMs(pending.submittedAt) <= lookupForMs) continue;
              cancelLate(engine, jobId, lookupForMs);
              return record(flowId, nodeId, pending, generation(jobId, request, 'error', [], `${engine.label} has no record of this run: it was probably stopped or restarted`));
            }
            if (ageMs(pending.submittedAt) > maxPendingMs) {
              await comfy.cancel(engine, promptIdOf(jobId)).catch(logged(jobId));
              return record(flowId, nodeId, pending, generation(jobId, request, 'error', [], `No result from ${engine.label} in ${maxPendingMs / 3_600_000} h; it was cancelled`));
            }
          }
        } finally {
          followed.delete(jobId);
          cancelled.delete(jobId);
          cutOff.delete(jobId);
        }
      });
    },

    cancel,

    starting(engineId) {
      const key = Symbol(engineId);
      sending.set(key, engineId);
      return () => void sending.delete(key);
    },

    runsOn: (engineId) =>
      [...followed.values()].filter((one) => one.engine.id === engineId).length + [...sending.values()].filter((one) => one === engineId).length,

    cancelOn(engineId) {
      for (const [jobId, { engine, pending }] of followed) {
        if (engine.id !== engineId) continue;
        cutOff.add(jobId);
        cancel(pending).catch(logged(jobId));
      }
    },
  };
}
