import type { Catalogue, CatalogueEntry } from '@spark-flow/core';
import { Check, ChevronDown, Search } from 'lucide-react';
import { useState } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/Popover';
import { trigger } from './ParamMenu';

const matches = (entry: CatalogueEntry, query: string, tags: ReadonlySet<string>) => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const text = `${entry.label} ${entry.note ?? ''} ${entry.tags.join(' ')}`.toLowerCase();
  return words.every((word) => text.includes(word)) && [...tags].every((tag) => entry.tags.includes(tag));
};

function Entry({ entry, chosen, onPick }: { entry: CatalogueEntry; chosen: boolean; onPick: () => void }) {
  return (
    <li>
      {/* Models that cannot be picked stay focusable, so a keyboard reaches them and hears why. */}
      <button
        type="button"
        aria-disabled={!entry.available}
        onClick={() => entry.available && onPick()}
        className="flex w-full items-start gap-3 rounded-lg px-2.5 py-2 text-left hover:bg-hover focus-visible:bg-hover focus-visible:outline-none aria-disabled:cursor-not-allowed aria-disabled:hover:bg-transparent aria-disabled:focus-visible:bg-hover"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-center gap-2">
            <span className={`truncate font-medium ${entry.available ? 'text-fg' : 'text-fg-muted'}`}>{entry.label}</span>
            {entry.why && (
              <span className="shrink-0 rounded-md bg-hover px-1.5 py-0.5 text-[11px] font-medium text-fg-muted">{entry.why}</span>
            )}
            {entry.sizeGb !== undefined && <span className="shrink-0 text-xs text-fg-subtle tabular-nums">{entry.sizeGb} GB</span>}
          </span>
          {entry.note && <span className="line-clamp-2 text-xs text-fg-subtle">{entry.note}</span>}
        </span>
        {chosen && <Check className="mt-0.5 size-4 shrink-0 text-fg" strokeWidth={2} />}
      </button>
    </li>
  );
}

// The model control: a popover with search and tag chips over every model for the node type, installed or not.
// Only the ones Studio can run now can be picked.
export function ModelPicker({ label, catalogue, value, onChange }: { label: string; catalogue: Catalogue; value: string | null; onChange: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [tags, setTags] = useState<ReadonlySet<string>>(new Set());
  const current = catalogue.entries.find((entry) => entry.id === value);
  const shown = catalogue.entries.filter((entry) => matches(entry, query, tags));
  const toggle = (tag: string) => setTags((now) => (now.has(tag) ? new Set([...now].filter((one) => one !== tag)) : new Set([...now, tag])));

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`${label}: ${current?.label ?? 'none installed'}`} className={`${trigger} gap-1.5`}>
          {current?.label ?? 'No model installed'}
          <ChevronDown className="size-3.5 text-fg-subtle" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="nodrag nowheel flex w-[360px] flex-col p-1.5">
        <label className="flex h-9 items-center gap-2 rounded-lg bg-hover/60 px-2.5">
          <Search className="size-4 text-fg-subtle" />
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label="Search all models"
            placeholder="Search all models…"
            className="min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-fg-subtle"
          />
        </label>
        {catalogue.tags.length > 0 && (
          <div className="flex flex-wrap gap-1.5 px-1 pt-2 pb-1">
            {catalogue.tags.map((tag) => (
              <button
                key={tag}
                type="button"
                aria-pressed={tags.has(tag)}
                onClick={() => toggle(tag)}
                className={`h-6 rounded-md px-2 text-xs font-medium focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none ${
                  tags.has(tag) ? 'bg-light text-on-light' : 'bg-hover text-fg-muted hover:text-fg'
                }`}
              >
                {tag}
              </button>
            ))}
          </div>
        )}
        <ul className="mt-1 max-h-80 overflow-y-auto">
          {shown.map((entry) => (
            <Entry
              key={entry.id}
              entry={entry}
              chosen={entry.id === value}
              onPick={() => {
                onChange(entry.id);
                setOpen(false);
              }}
            />
          ))}
          {shown.length === 0 && <li className="px-2.5 py-6 text-center text-[13px] text-fg-subtle">No model matches</li>}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
