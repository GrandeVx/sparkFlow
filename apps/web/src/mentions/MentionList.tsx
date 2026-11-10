import { createPortal } from 'react-dom';
import { fileUrl } from '../api/studio';
import { portBg, portIcon } from '../canvas/catalog';
import type { Mentionable } from './useMentionables';

type Props = { id: string; options: readonly Mentionable[]; active: number; x: number; y: number; onPick: (edge: string) => void };

// The inputs a prompt can mention, under the caret. The field keeps the focus: it moves `active` with the arrow
// keys and picks with Enter or Tab; the mouse picks on press, before the field would lose the focus.
export function MentionList({ id, options, active, x, y, onPick }: Props) {
  return createPortal(
    <ul
      id={id}
      role="listbox"
      aria-label="Connected inputs"
      className="fixed z-50 max-h-64 w-60 overflow-y-auto rounded-xl border border-line bg-raised/95 p-1.5 text-sm text-fg shadow-float backdrop-blur-md"
      style={{ left: x, top: y + 6 }}
    >
      {options.length === 0 && <li className="px-2 py-1.5 text-[13px] text-fg-subtle">No connected input has that name</li>}
      {options.map((option, index) => {
        const Icon = portIcon[option.type];
        return (
          <li
            key={option.edge}
            id={`${id}-${option.edge}`}
            role="option"
            aria-selected={index === active}
            onMouseDown={(event) => {
              event.preventDefault();
              onPick(option.edge);
            }}
            className="flex h-9 cursor-default items-center gap-2.5 rounded-lg px-2 font-medium aria-selected:bg-hover"
          >
            {option.thumb?.type === 'image' ? (
              <img src={fileUrl(option.thumb.path)} alt="" className="size-6 rounded-md object-cover" />
            ) : option.thumb?.type === 'video' ? (
              <video src={fileUrl(option.thumb.path)} muted preload="metadata" className="size-6 rounded-md object-cover" />
            ) : (
              <span className={`flex size-6 items-center justify-center rounded-md ${portBg[option.type]}`}>
                <Icon className="size-3.5 text-fg" strokeWidth={2} />
              </span>
            )}
            <span className="truncate">{option.name}</span>
            <span className={`ml-auto size-2 shrink-0 rounded-full ${portBg[option.type]}`} aria-label={option.type} />
          </li>
        );
      })}
    </ul>,
    document.body,
  );
}
