import { useEngineJob, useJob } from '../api/studio';
import { useTelaJob } from '../api/tela';
import { useCanvas } from '../canvas/store';
import type { NodeData } from '../flow/convert';
import { useRuns } from '../run/runs';
import { runView, type RunView } from '../run/runView';
import { useLive } from '../status/live';

export type NodeRun = {
  view: RunView;
  running: boolean;
  // A run or cancel request is in flight.
  starting: boolean;
  // A "Run from here" that runs this node later (or did): it cannot run alone meanwhile.
  chained: boolean;
  // The last refusal, unless Studio also recorded it as the node's failed run, which shows it already.
  error: string | undefined;
};

// A node's run as its card shows it.
export function useNodeRun(id: string, data: NodeData): NodeRun {
  const starting = useRuns((state) => state.starting[id] ?? false);
  const refused = useRuns((state) => state.errors[id]);
  const chained = useCanvas((state) => state.meta?.chain?.status === 'running' && state.meta.chain.steps.some((step) => step.node === id));
  const jobs = useLive((state) => state.jobs);
  const job = useJob(data.pendingJob?.jobId);
  const request = data.pendingJob?.request;
  const engineId = request?.target === 'ltx' ? String(request.params['engine']) : undefined;
  const engineJob = useEngineJob(engineId, engineId === undefined ? undefined : data.pendingJob?.jobId);
  const telaJob = useTelaJob(request?.target === 'tela' ? data.pendingJob?.jobId : undefined).data;
  const view = runView(data, starting, job, jobs, engineJob, telaJob);
  const error = refused !== undefined && refused !== data.generations.at(-1)?.error ? refused : undefined;
  return { view, running: view.state !== 'idle', starting, chained, error };
}
