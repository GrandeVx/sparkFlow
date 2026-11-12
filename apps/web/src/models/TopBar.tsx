import { HardDrive, KeyRound, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { useHfToken } from '../api/packages';
import { HfTokenDialog } from './HfTokenDialog';

// The Spark is shared with large models: below this much free, a new one may not fit.
const LOW_FREE_PCT = 15;

function FreeDisk({ free, total }: { free: number | undefined; total: number | undefined }) {
  if (free === undefined || total === undefined) return <p className="flex-1 text-[13px] text-fg-subtle">Reading the free disk space…</p>;
  const used = 100 - (free / total) * 100;
  const low = 100 - used < LOW_FREE_PCT;
  return (
    <div className="min-w-0 flex-1">
      <p className={`flex items-center gap-2.5 text-[13px] font-medium ${low ? 'text-warning' : 'text-fg'}`}>
        {low ? <TriangleAlert className="size-4 shrink-0" strokeWidth={1.75} /> : <HardDrive className="size-4 shrink-0 text-fg-muted" strokeWidth={1.75} />}
        <span className="tabular-nums">
          {Math.round(free)} GB free <span className="font-normal text-fg-subtle">of {Math.round(total)} GB</span>
        </span>
        <span className="h-1.5 w-32 overflow-hidden rounded-full bg-raised" aria-hidden>
          <span className={`block h-full rounded-full ${low ? 'bg-warning' : 'bg-fg-muted'}`} style={{ width: `${used}%` }} />
        </span>
      </p>
      {low && <p className="mt-0.5 ml-6.5 text-xs text-warning/80">The disk is {Math.round(used)}% full: check a model’s size before installing it.</p>}
    </div>
  );
}

// Always at the top of the Models page: the free disk, and whether a Hugging Face token is saved, with its dialog.
// `page`: the gated model's Hugging Face page, for the dialog.
export function TopBar({ free, total, page }: { free: number | undefined; total: number | undefined; page: string }) {
  const token = useHfToken();
  const [open, setOpen] = useState(false);
  const set = token.data?.set === true;
  const words = token.isPending ? 'Reading…' : token.error ? 'Could not be read' : token.data === null ? 'Not available yet' : set ? 'Saved' : 'Not set';
  return (
    <div className="mb-6 flex items-center gap-6 rounded-node border border-line bg-node px-4 py-3">
      <FreeDisk free={free} total={total} />
      <span className="h-6 w-px bg-line" />
      <p className="flex items-center gap-2.5 text-[13px]">
        <KeyRound className="size-4 text-fg-muted" strokeWidth={1.75} />
        <span className="text-fg">Hugging Face token</span>
        <span className={set ? 'text-fg-muted' : 'text-fg-subtle'}>{words}</span>
      </p>
      <button
        type="button"
        disabled={token.isPending}
        onClick={() => setOpen(true)}
        className="-ml-3 h-7 rounded-md px-2 text-xs font-medium text-fg-muted hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:opacity-40"
      >
        {set ? 'Change' : 'Set'}
      </button>
      {open && <HfTokenDialog set={set} available={token.data != null} page={page} onClose={() => setOpen(false)} />}
    </div>
  );
}
