import { isStale, selectedGeneration } from '@spark-flow/core';
import { Check, CircleAlert, CircleSlash, Clock, LoaderCircle, SkipForward, type LucideIcon } from 'lucide-react';
import { useCanvas } from '../canvas/store';
import { toFlow, toFlowNode } from '../flow/convert';
import type { StepView } from '../run/chainView';
import { useChain } from '../run/useChain';
import { Tooltip } from '../ui/Tooltip';

// Whether the node's output was made from other inputs than it has now. Not while it runs: the run will answer it.
function useStale(id: string): boolean {
  return useCanvas((state) => {
    const node = state.nodes.find((one) => one.id === id);
    if (state.meta === null || node === undefined || node.data.pendingJob || node.data.submitting) return false;
    if (selectedGeneration(toFlowNode(node))?.inputsHash === undefined) return false;
    return isStale(toFlow(state.meta, state.nodes, state.edges), id);
  });
}

// A small dot beside the name of a node whose output is out of date.
export function StaleMarker({ id }: { id: string }) {
  const stale = useStale(id);
  if (!stale) return null;
  return (
    <Tooltip label="Its inputs or settings changed since this output was made. Run it again to update it.">
      <span role="img" aria-label="Out of date" tabIndex={0} className="nodrag flex size-3.5 shrink-0 items-center justify-center rounded-full focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none">
        <span className="size-1.5 rounded-full bg-fg-muted" />
      </span>
    </Tooltip>
  );
}

const steps: Record<StepView['state'], { label: string; icon: LucideIcon; tone: string }> = {
  waiting: { label: 'Waiting', icon: Clock, tone: 'text-fg-muted' },
  running: { label: 'Running', icon: LoaderCircle, tone: 'text-fg' },
  done: { label: 'Done', icon: Check, tone: 'text-fg-muted' },
  passed: { label: 'Done', icon: Check, tone: 'text-fg-muted' },
  failed: { label: 'Failed', icon: CircleAlert, tone: 'text-danger' },
  cancelled: { label: 'Cancelled', icon: CircleSlash, tone: 'text-fg-muted' },
  skipped: { label: 'Skipped', icon: SkipForward, tone: 'text-fg-subtle' },
};

// The node's step in the flow's "Run from here", while it runs and after, until its outcome is closed.
export function ChainBadge({ id }: { id: string }) {
  const step = useChain()?.steps[id];
  if (step === undefined) return null;
  const { label, icon: Icon, tone } = steps[step.state];
  const badge = (
    <span
      tabIndex={step.why ? 0 : undefined}
      className={`nodrag flex shrink-0 items-center gap-1 rounded-md bg-raised px-1.5 py-0.5 text-[11px] font-medium ${tone} focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none`}
    >
      <Icon className={`size-3 ${step.state === 'running' ? 'animate-spin' : ''}`} strokeWidth={2} />
      {label}
    </span>
  );
  return step.why ? <Tooltip label={<span className="block max-w-64">{step.why}</span>}>{badge}</Tooltip> : badge;
}
