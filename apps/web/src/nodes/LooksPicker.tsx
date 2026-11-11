import { lookLimit, type Look, type StudioLora } from '@spark-flow/core';
import { Check, Search } from 'lucide-react';
import { useState } from 'react';
import { useLoraGroups } from '../api/studio';
import { useCanvas } from '../canvas/store';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/Popover';
import { trigger } from './ParamMenu';

const matches = (recipe: StudioLora, query: string) => {
  const text = `${recipe.name} ${recipe.notes ?? ''} ${recipe.author ?? ''} ${recipe.trigger ?? ''}`.toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => text.includes(word));
};

// A new look: the recipe's own strength, and its first style when it has styles.
function lookOf(recipe: StudioLora): Look {
  const [style] = Object.keys(recipe.styles);
  return style === undefined ? { id: recipe.id, strength: recipe.strength } : { id: recipe.id, strength: recipe.strength, style };
}

// The Looks control: a popover in the model picker's style over the looks Studio offers a clip, by group, with search.
// Picking one adds it to the node (at most `lookLimit`), picking it again removes it.
export function LooksPicker({ id, looks, recipes }: { id: string; looks: readonly Look[]; recipes: readonly StudioLora[] }) {
  const updateNode = useCanvas((state) => state.updateNode);
  const groups = (useLoraGroups() ?? []).filter((group) => recipes.some((recipe) => recipe.category.includes(group.id)));
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState<string | null>(null);
  const shown = recipes.filter((recipe) => matches(recipe, query) && (group === null || recipe.category.includes(group)));
  const full = looks.length >= lookLimit;
  const toggle = (recipe: StudioLora) => {
    const added = looks.some((look) => look.id === recipe.id);
    if (!added && full) return;
    updateNode(id, { looks: added ? looks.filter((look) => look.id !== recipe.id) : [...looks, lookOf(recipe)] });
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`Looks: ${looks.length === 0 ? 'none' : looks.length}`} disabled={recipes.length === 0} className={trigger}>
          {looks.length === 0 ? 'Looks' : `Looks · ${looks.length}`}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="nodrag nowheel flex w-[360px] flex-col p-1.5">
        <label className="flex h-9 items-center gap-2 rounded-lg bg-hover/60 px-2.5">
          <Search className="size-4 text-fg-subtle" />
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label="Search looks"
            placeholder="Search looks…"
            className="min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-fg-subtle"
          />
        </label>
        {groups.length > 0 && (
          <div className="flex flex-wrap gap-1.5 px-1 pt-2 pb-1">
            {groups.map((one) => (
              <button
                key={one.id}
                type="button"
                aria-pressed={group === one.id}
                onClick={() => setGroup((now) => (now === one.id ? null : one.id))}
                className={`h-6 rounded-md px-2 text-xs font-medium focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none ${
                  group === one.id ? 'bg-light text-on-light' : 'bg-hover text-fg-muted hover:text-fg'
                }`}
              >
                {one.name.replace(/^\d+\s+/, '')}
              </button>
            ))}
          </div>
        )}
        {full && <p className="px-2.5 pt-1.5 text-xs text-fg-subtle">At most {lookLimit} looks on one clip. Remove one to add another.</p>}
        <ul className="mt-1 max-h-80 overflow-y-auto">
          {shown.map((recipe) => {
            const added = looks.some((look) => look.id === recipe.id);
            return (
              <li key={recipe.id}>
                <button
                  type="button"
                  aria-pressed={added}
                  aria-disabled={!added && full}
                  onClick={() => toggle(recipe)}
                  className="flex w-full items-start gap-3 rounded-lg px-2.5 py-2 text-left hover:bg-hover focus-visible:bg-hover focus-visible:outline-none aria-disabled:cursor-not-allowed aria-disabled:hover:bg-transparent aria-disabled:focus-visible:bg-hover"
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex items-center gap-2">
                      <span className={`truncate font-medium ${!added && full ? 'text-fg-muted' : 'text-fg'}`}>{recipe.name}</span>
                      {recipe.needs === 'first-last' && (
                        <span className="shrink-0 rounded-md bg-hover px-1.5 py-0.5 text-[11px] font-medium text-fg-muted">First and last frame</span>
                      )}
                    </span>
                    {recipe.notes && <span className="line-clamp-1 text-xs text-fg-subtle">{recipe.notes}</span>}
                    {recipe.author && <span className="text-xs text-fg-subtle">by {recipe.author}</span>}
                  </span>
                  {added && <Check className="mt-0.5 size-4 shrink-0 text-fg" strokeWidth={2} />}
                </button>
              </li>
            );
          })}
          {shown.length === 0 && <li className="px-2.5 py-6 text-center text-[13px] text-fg-subtle">No look matches</li>}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
