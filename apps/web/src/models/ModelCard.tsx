import type { ModelImage } from '@spark-flow/core';
import { ChevronDown } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { CardImage, type Tint } from './CardImage';

export const primaryButton =
  'h-8 shrink-0 rounded-lg bg-light px-3 text-[13px] font-medium text-on-light hover:opacity-90 focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:opacity-40';
export const secondaryButton =
  'h-8 shrink-0 rounded-lg border border-line-strong px-3 text-[13px] font-medium text-fg hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:opacity-40';

export type CardProps = {
  title: string;
  publisher?: string | undefined;
  description?: string | undefined;
  image?: ModelImage | undefined;
  tint: Tint;
  chips: readonly string[];
  adult?: boolean | undefined;
  ribbon?: string | undefined;
  badge?: ReactNode;
  // A word beside the name ("Recommended").
  tag?: string | undefined;
  // The quiet line saying where it is ("Installed · 22 GB"), and what to do about it.
  state: ReactNode;
  action?: ReactNode;
  // Under the chips: how long it takes here, and what is happening now (an install's progress).
  stats?: ReactNode;
  live?: ReactNode;
  // Licence, size, files, install command: behind Details.
  details?: ReactNode;
};

// A model: its image, name and maker, what it does, its chips, then a quiet footer with its state, Details and one
// action. Details open under the footer.
export function ModelCard({ title, publisher, description, image, tint, chips, adult, ribbon, badge, tag, state, action, stats, live, details }: CardProps) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  return (
    <article className="flex min-w-0 flex-col overflow-hidden rounded-node border border-line bg-node">
      <CardImage label={title} image={image} tint={tint} ribbon={ribbon} badge={badge} />
      <div className="-mt-3 flex flex-1 flex-col px-4 pb-4">
        <h3 className="relative flex items-baseline gap-2 text-[15px] font-medium text-fg">
          <span className="truncate">{title}</span>
          {tag && <span className="shrink-0 text-xs font-normal text-fg-muted">{tag}</span>}
        </h3>
        {publisher && <p className="truncate text-[13px] text-fg-subtle">{publisher}</p>}
        {description && <p className="mt-2 line-clamp-2 min-h-[2lh] text-[13px] leading-snug text-fg-muted">{description}</p>}
        {(chips.length > 0 || adult) && (
          <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="What it does">
            {adult && <li className="rounded-md border border-danger/35 px-1.5 py-0.5 text-[11px] font-semibold text-danger">18+</li>}
            {chips.map((chip) => (
              <li key={chip} className="rounded-md bg-raised px-1.5 py-0.5 text-[11px] text-fg-muted">
                {chip}
              </li>
            ))}
          </ul>
        )}
        {stats && <div className="mt-3 text-xs [&_p]:text-xs">{stats}</div>}
        {live && <div className="mt-3">{live}</div>}
      </div>
      <div className="mt-auto flex min-h-13 items-center gap-2 border-t border-line px-4 py-2.5">
        <div className="min-w-0 flex-1 text-xs text-fg-subtle">{state}</div>
        {details && (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={panel}
            onClick={() => setOpen(!open)}
            className="flex h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-medium text-fg-muted hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none"
          >
            Details
            <ChevronDown className={`size-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
        )}
        {action}
      </div>
      {details && open && (
        <div id={panel} className="flex flex-col gap-3 border-t border-line bg-canvas/40 px-4 py-3 text-[13px] text-fg-muted">
          {details}
        </div>
      )}
    </article>
  );
}

// One row of the details: a quiet label over its value.
export function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] font-medium tracking-wide text-fg-subtle uppercase">{label}</p>
      <div className="mt-0.5 leading-relaxed select-text">{children}</div>
    </div>
  );
}

// The state line's dot: filled when it is there, hollow when not, amber when something needs doing.
export function StateDot({ tone }: { tone: 'on' | 'off' | 'warn' }) {
  const look = { on: 'bg-fg-muted', off: 'border border-fg-subtle', warn: 'bg-warning' }[tone];
  return <span className={`mr-1.5 inline-block size-1.5 shrink-0 translate-y-[-1px] rounded-full ${look}`} />;
}
