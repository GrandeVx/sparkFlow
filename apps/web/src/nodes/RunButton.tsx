import { ChevronDown, Play, SkipForward, Square } from 'lucide-react';
import { cancelNode, runFrom, runNode } from '../run/runs';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '../ui/Menu';
import type { NodeRun } from './useNodeRun';

const half = 'h-full focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:opacity-50';

// Run and its dropdown (Run, Run from here); Cancel in its place while the node runs, which on a step of a "Run from
// here" cancels the whole chain. While a chain will run the node, it cannot run alone. `onRun` in place of a run, for
// a node that cannot run now (an LLM that is stopped offers to start it).
export function RunButton({ id, run, onRun = () => void runNode(id) }: { id: string; run: NodeRun; onRun?: () => void }) {
  const { running, chained } = run;
  const busy = run.starting || chained;
  const onCancel = () => void cancelNode(id);
  if (running) {
    return (
      <button
        type="button"
        disabled={run.starting}
        onClick={onCancel}
        className="nodrag flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-line-strong px-2.5 text-[13px] font-medium text-fg hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:opacity-50"
      >
        <Square className="size-3 fill-current" strokeWidth={0} />
        {chained ? 'Cancel all' : 'Cancel'}
      </button>
    );
  }
  return (
    <div className="nodrag flex h-7 shrink-0 items-center rounded-md bg-light text-[13px] font-medium text-on-light">
      <button type="button" disabled={busy} onClick={onRun} title={chained ? 'Waiting for its turn in "Run from here"' : undefined} className={`${half} rounded-l-md pr-2 pl-2.5`}>
        Run
      </button>
      <span className="h-3.5 w-px bg-on-light/20" />
      <Menu>
        <MenuTrigger asChild>
          <button type="button" aria-label="More ways to run" className={`${half} flex items-center rounded-r-md pr-1.5 pl-1`}>
            <ChevronDown className="size-3.5" strokeWidth={2} />
          </button>
        </MenuTrigger>
        <MenuContent align="end">
          <MenuItem icon={<Play />} disabled={busy} onSelect={onRun}>
            Run
          </MenuItem>
          <MenuItem icon={<SkipForward />} disabled={busy} onSelect={() => void runFrom(id)}>
            Run from here
            <span className="ml-auto pl-4 text-xs font-normal text-fg-subtle">and downstream</span>
          </MenuItem>
        </MenuContent>
      </Menu>
    </div>
  );
}
