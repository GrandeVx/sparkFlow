import { ltxOutputNode, ltxParamsSchema, ltxWorkflow, type Generation, type PendingJob, type VideoEngine } from '@spark-flow/core';
import { setTimeout as sleep } from 'node:timers/promises';
import { endedRun, type ComfyClient } from '../engines/comfy';
import { ageMs, generation } from './results';

// A run on an engine's ComfyUI is `ltx-<prompt id>`: we choose the prompt id, so the run is recorded before it is sent.
export const ltxJobId = (promptId: string) => `ltx-${promptId}`;
const promptIdOf = (jobId: string) => jobId.replace(/^ltx-/, '');

export type LtxRuns = {
  // Sends the run's workflow to the engine under the run's prompt id. Throws when the engine gives no clear answer.
  submit(engine: VideoEngine, pending: PendingJob): ReturnType<ComfyClient['submit']>;
  // Follows a run to its end (after a restart of our server too) and records its generation.
  follow(flowId: string, nodeId: string, pending: PendingJob): void;
  // Takes the run out of ComfyUI's queue or interrupts it; its follower then records it as cancelled.
  cancel(pending: PendingJob): Promise<void>;
  // The runs being followed on an engine, and cancelling them all (before the engine is stopped).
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
  // An engine that does not answer this long has stopped: its run is given up.
  silentForMs?: number;
  signal?: AbortSignal | undefined;
};

// Polls the engine's queue and history until the run ends, then downloads its clip into our media folder. A run the
// engine no longer knows (stopped or restarted) is an error; one we cancelled is cancelled however it ends.
export function ltxRuns({ comfy, record, once, pollMs, maxPendingMs, silentForMs = 3 * 60_000, signal }: Options): LtxRuns {
  // The runs being followed, by job id, with their engine.
  const followed = new Map<string, VideoEngine>();
  const cancelled = new Set<string>();
  // A server shutting down leaves the run as it is: the next start follows it again.
  const stopping = () => signal?.aborted === true;
  const engineOf = (pending: PendingJob) => {
    const params = ltxParamsSchema.safeParse(pending.request.params);
    return params.success ? comfy.engines.find((one) => one.id === params.data.engine) : undefined;
  };

  async function ended(pending: PendingJob, engine: VideoEngine, outcome: Parameters<typeof endedRun>[0]): Promise<Generation> {
    const result = endedRun(outcome, ltxOutputNode, engine.label);
    const { jobId, request } = pending;
    if (cancelled.has(jobId)) return generation(jobId, request, 'cancelled');
    if (!result.ok) return generation(jobId, request, result.cancelled ? 'cancelled' : 'error', [], result.cancelled ? undefined : result.error);
    return comfy.download(engine, result.file, signal ?? new AbortController().signal).then(
      (path) => generation(jobId, request, 'ok', [{ type: 'video', path }]),
      (error: unknown) => {
        console.error(`[runner] downloading the clip of ${jobId} failed:`, error);
        return generation(jobId, request, 'error', [], `The clip could not be saved: ${error instanceof Error ? error.message : String(error)}`);
      },
    );
  }

  const cancel = async (pending: PendingJob) => {
    const engine = engineOf(pending);
    cancelled.add(pending.jobId);
    if (engine !== undefined) await comfy.cancel(engine, promptIdOf(pending.jobId));
  };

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
        followed.set(jobId, engine);
        try {
          for (let silentSince: number | null = null; !stopping(); await sleep(pollMs)) {
            const place = await comfy.where(engine, promptIdOf(jobId)).catch((error: unknown) => {
              if (silentSince === null) console.error(`[runner] polling ${jobId} on ${engine.label} failed, retrying:`, error);
              return null;
            });
            if (place === null) {
              silentSince ??= Date.now();
              // A stop of the engine cut it off on purpose.
              if (cancelled.has(jobId)) return record(flowId, nodeId, pending, generation(jobId, request, 'cancelled'));
              if (Date.now() - silentSince > silentForMs) {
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
              return record(flowId, nodeId, pending, cancelled.has(jobId)
                ? generation(jobId, request, 'cancelled')
                : generation(jobId, request, 'error', [], `${engine.label} has no record of this run: it was probably stopped or restarted`));
            }
            if (ageMs(pending.submittedAt) > maxPendingMs) {
              await cancel(pending).catch((error: unknown) => console.error(`[runner] cancelling ${jobId} failed:`, error));
              return record(flowId, nodeId, pending, generation(jobId, request, 'error', [], `No result from ${engine.label} in ${maxPendingMs / 3_600_000} h; it was cancelled`));
            }
          }
        } finally {
          followed.delete(jobId);
          cancelled.delete(jobId);
        }
      });
    },

    cancel,

    runsOn: (engineId) => [...followed.values()].filter((one) => one.id === engineId).length,

    cancelOn(engineId) {
      for (const [jobId, engine] of followed) {
        if (engine.id !== engineId) continue;
        cancelled.add(jobId);
        comfy.cancel(engine, promptIdOf(jobId)).catch((error: unknown) => console.error(`[runner] cancelling ${jobId} failed:`, error));
      }
    },
  };
}
