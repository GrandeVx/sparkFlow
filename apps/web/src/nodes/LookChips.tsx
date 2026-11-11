import { strengthRange, type Look, type StudioLora } from '@spark-flow/core';
import { ChevronDown, X } from 'lucide-react';
import { useCanvas } from '../canvas/store';
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from '../ui/Menu';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/Popover';

const part = 'nodrag flex h-6 items-center gap-1 rounded-md px-1.5 text-fg-muted hover:bg-line hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none';

// A look on the node: its name, its strength (a slider over the recipe's advised range), its style when the recipe
// has styles, and a control removing it.
function LookChip({ look, recipe, onChange, onRemove }: { look: Look; recipe: StudioLora | undefined; onChange: (look: Look) => void; onRemove: () => void }) {
  const name = recipe?.name ?? look.id;
  const styles = Object.keys(recipe?.styles ?? {});
  const [min, max] = recipe ? strengthRange(recipe) : [0.1, 2];
  return (
    <span className="flex h-7 items-center gap-0.5 rounded-lg bg-hover pr-0.5 pl-2.5 text-xs">
      <span className="mr-1 font-medium text-fg">{name}</span>
      {recipe && (
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" aria-label={`${name} strength: ${look.strength}`} className={`${part} tabular-nums`}>
              {look.strength}
            </button>
          </PopoverTrigger>
          <PopoverContent align="center" className="nodrag flex w-64 flex-col gap-2.5 p-3.5 text-[13px]">
            <span className="flex justify-between">
              <span className="text-fg-subtle">Strength</span>
              <span className="font-medium tabular-nums">{look.strength}</span>
            </span>
            <input
              type="range"
              aria-label={`${name} strength`}
              min={min}
              max={max}
              step={0.05}
              value={look.strength}
              onChange={(event) => onChange({ ...look, strength: Number(event.target.value) })}
              className="accent-fg"
            />
            <span className="flex justify-between text-xs text-fg-subtle tabular-nums">
              <span>{min}</span>
              {look.strength !== recipe.strength && (
                <button type="button" onClick={() => onChange({ ...look, strength: recipe.strength })} className="font-medium text-fg-muted hover:text-fg">
                  Use {recipe.strength}
                </button>
              )}
              <span>{max}</span>
            </span>
          </PopoverContent>
        </Popover>
      )}
      {styles.length > 0 && (
        <Menu>
          <MenuTrigger asChild>
            <button type="button" aria-label={`${name} style: ${look.style ?? 'none'}`} className={`${part} max-w-36`}>
              <span className="truncate">{look.style ?? 'Style'}</span>
              <ChevronDown className="size-3 shrink-0" />
            </button>
          </MenuTrigger>
          <MenuContent align="start">
            <MenuRadioGroup value={look.style ?? ''} onValueChange={(style) => onChange({ ...look, style })}>
              {styles.map((style) => (
                <MenuRadioItem key={style} value={style} note={recipe?.styles[style] || undefined}>
                  {style}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuContent>
        </Menu>
      )}
      <button type="button" aria-label={`Remove ${name}`} onClick={onRemove} className={part}>
        <X className="size-3" strokeWidth={2.25} />
      </button>
    </span>
  );
}

// The node's looks, as chips under its prompt.
export function LookChips({ id, looks, recipes }: { id: string; looks: readonly Look[]; recipes: readonly StudioLora[] }) {
  const updateNode = useCanvas((state) => state.updateNode);
  if (looks.length === 0) return null;
  const set = (next: Look[]) => updateNode(id, { looks: next });
  return (
    <div className="flex flex-wrap gap-1.5 px-4 pb-3">
      {looks.map((look, index) => (
        <LookChip
          key={`${look.id}-${index}`}
          look={look}
          recipe={recipes.find((one) => one.id === look.id)}
          onChange={(changed) => set(looks.map((one, at) => (at === index ? changed : one)))}
          onRemove={() => set(looks.filter((_, at) => at !== index))}
        />
      ))}
    </div>
  );
}
