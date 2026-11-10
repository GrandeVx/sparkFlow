import { CircleAlert, CircleCheck, CircleSlash, LoaderCircle, Square, X } from 'lucide-react';
import { cancelNode, useRuns } from '../run/runs';
import { dismissChain, useChain } from '../run/useChain';
import { useCanvas } from './store';

const button =
  'flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:opacity-50';

// Above the toolbar: the flow's "Run from here", how far it got, and the one place to cancel it; once it ended, how it
// went, until closed. Each node shows its own step beside its name.
export function ChainBar() {
  const view = useChain();
  const from = useCanvas((state) => (view ? state.nodes.find((node) => node.id === view.from)?.data.name : undefined));
  const cancelling = useRuns((state) => (view ? (state.starting[view.from] ?? false) : false));
  if (view === null) return null;
  const failed = view.status === 'failed' || view.status === 'cancelled';
  const Icon = { running: LoaderCircle, done: CircleCheck, failed: CircleAlert, cancelled: CircleSlash }[view.status];
  return (
    <div
      role="status"
      className="absolute bottom-24 left-1/2 z-10 flex h-12 -translate-x-1/2 items-center gap-3 rounded-xl border border-line bg-node pr-1.5 pl-4 text-[13px] shadow-float"
    >
      <Icon
        className={`size-4 shrink-0 ${view.running ? 'animate-spin text-fg' : view.status === 'failed' ? 'text-danger' : failed ? 'text-fg-muted' : 'text-fg'}`}
        strokeWidth={1.75}
      />
      <span className="font-medium whitespace-nowrap text-fg">Run from {from ?? 'here'}</span>
      <span className="whitespace-nowrap text-fg-muted tabular-nums">{view.outcome}</span>
      {view.running ? (
        <button type="button" disabled={cancelling} onClick={() => void cancelNode(view.from)} className={`${button} border border-line-strong text-fg`}>
          <Square className="size-3 fill-current" strokeWidth={0} />
          Cancel run
        </button>
      ) : (
        <button type="button" aria-label="Close" onClick={() => dismissChain(view.id)} className={`${button} text-fg-subtle hover:text-fg`}>
          <X className="size-4" />
        </button>
      )}
    </div>
  );
}
