import type { EngineJob, FlowNode, StudioJobList, StudioJobView } from '@spark-flow/core';
import { fileUrl } from '../api/studio';
import type { TelaJobView } from '../api/tela';

export type RunView =
  | { state: 'idle' }
  // Being sent to Studio, or Studio has not said anything about the job yet.
  | { state: 'starting' }
  // `ahead`: jobs Studio runs before this one, running or queued; null when not known.
  | { state: 'queued'; ahead: number | null }
  | { state: 'running'; stage: string | null; at: number; of: number; preview: string | null }
  // Studio has finished the job; our server is recording it.
  | { state: 'finishing' };

const ended = new Set(['done', 'failed', 'cancelled']);

// Jobs before `id` in Studio's queue: the running ones and the queued ones older than it (the list is newest first).
function aheadOf(id: string, jobs: StudioJobList): number | null {
  const index = jobs.findIndex((job) => job.id === id);
  if (index === -1) return null;
  const running = jobs.filter((job) => job.status === 'running').length;
  return running + jobs.slice(index + 1).filter((job) => job.status === 'queued').length;
}

// What a node's run looks like, from the node's runner fields, a run request in flight (`starting`), the job as
// last polled and the job list of Studio's event stream; for a run on an engine of ours, where `engine` says it is.
export function runView(
  node: Pick<FlowNode, 'pendingJob' | 'submitting'>,
  starting: boolean,
  job: StudioJobView | undefined,
  jobs: StudioJobList,
  engine?: EngineJob,
  tela?: TelaJobView | null,
): RunView {
  const id = node.pendingJob?.jobId;
  if (id === undefined) return starting || node.submitting !== undefined ? { state: 'starting' } : { state: 'idle' };
  if (node.pendingJob?.request.target === 'tela') {
    if (tela?.state === 'running') {
      return { state: 'running', stage: tela.stage, at: tela.at, of: tela.of, preview: null };
    }
    return { state: 'running', stage: 'running Tela', at: 0, of: 0, preview: null };
  }
  // The engine tells no steps: a running clip shows only that it renders.
  if (node.pendingJob?.request.target === 'ltx') {
    if (engine?.state === 'queued') return { state: 'queued', ahead: engine.ahead };
    if (engine?.state === 'running') return { state: 'running', stage: 'rendering', at: 0, of: 0, preview: null };
    return engine?.state === 'done' ? { state: 'finishing' } : { state: 'starting' };
  }
  // A still being taken: Studio answers at once, our own ffmpeg in a moment.
  if (node.pendingJob?.request.target === 'frame') return { state: 'running', stage: 'taking the frame', at: 0, of: 0, preview: null };
  // A part being cut by our own ffmpeg.
  if (node.pendingJob?.request.target === 'trim') return { state: 'running', stage: 'trimming', at: 0, of: 0, preview: null };
  // Studio's export is done; our server mixes its sound.
  if (node.pendingJob?.mixing !== undefined) return { state: 'running', stage: 'mixing the audio', at: 0, of: 0, preview: null };
  const listed = jobs.find((one) => one.id === id);
  const polled = job?.id === id ? job : undefined;
  // The stream may be fresher than the last poll about a job that has just ended.
  const status = listed !== undefined && ended.has(listed.status) ? listed.status : (polled?.status ?? listed?.status);
  if (status === undefined) return { state: 'starting' };
  if (ended.has(status)) return { state: 'finishing' };
  if (status === 'queued') return { state: 'queued', ahead: aheadOf(id, jobs) };
  const progress = polled?.progress ?? listed?.progress ?? null;
  const preview = polled?.preview ? `${fileUrl(polled.preview)}?v=${polled.preview_at ?? 0}` : null;
  return { state: 'running', stage: progress?.stage ?? null, at: progress?.at ?? 0, of: progress?.of ?? 0, preview };
}
