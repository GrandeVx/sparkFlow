import { Copy, Ellipsis, Pencil, Plus, Trash2 } from 'lucide-react';
import { useRef, useState, type ReactNode, type RefObject } from 'react';
import { Link } from 'wouter';
import type { FlowSummary } from '../api/flows';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '../ui/Menu';
import { Cover } from './Cover';
import { relativeTime } from './relativeTime';

export const coverBox = 'aspect-[14/9] overflow-hidden rounded-node border border-line bg-node';

type Actions = { onRename(name: string): void; onDuplicate(): void; onDelete(): void };

// A flow: its cover opens it, its name and last edit beneath. With `actions`, a menu on the cover renames (in
// place), duplicates and deletes it.
export function FlowCard({ flow, now, actions }: { flow: FlowSummary; now: number; actions?: Actions }) {
  const [draft, setDraft] = useState<string | null>(null);
  // The card's menu button: the focus goes back to it once a rename ends.
  const trigger = useRef<HTMLButtonElement>(null);
  const cancelled = useRef(false);
  const end = () => {
    setDraft(null);
    requestAnimationFrame(() => trigger.current?.focus());
  };
  const commit = () => {
    const name = draft?.trim();
    if (name && name !== flow.name && !cancelled.current) actions?.onRename(name);
    cancelled.current = false;
    end();
  };
  return (
    <div className="group relative flex min-w-0 flex-col">
      <Link
        href={`/flows/${flow.id}`}
        aria-label={`Open ${flow.name}`}
        className={`${coverBox} transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none`}
      >
        <Cover asset={flow.cover} />
      </Link>
      {actions && (
        <CardMenu trigger={trigger} onRename={() => setDraft(flow.name)} onDuplicate={actions.onDuplicate} onDelete={actions.onDelete} />
      )}
      {draft === null ? (
        <span className="mt-3 truncate text-[15px] font-medium text-fg">{flow.name}</span>
      ) : (
        <input
          aria-label="Flow name"
          autoFocus
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onFocus={(event) => event.currentTarget.select()}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
            if (event.key === 'Escape') {
              cancelled.current = true;
              event.currentTarget.blur();
            }
          }}
          className="mt-2 -ml-2 h-8 rounded-md bg-hover px-2 text-[15px] font-medium text-fg outline-none focus-visible:ring-2 focus-visible:ring-focus"
        />
      )}
      <span className="mt-0.5 text-[13px] text-fg-subtle">{flow.running ? 'Running now' : relativeTime(flow.updatedAt, now)}</span>
    </div>
  );
}

function CardMenu({
  trigger,
  onRename,
  onDuplicate,
  onDelete,
}: {
  trigger: RefObject<HTMLButtonElement | null>;
  onRename(): void;
  onDuplicate(): void;
  onDelete(): void;
}) {
  return (
    <Menu modal={false}>
      <MenuTrigger asChild>
        <button
          ref={trigger}
          type="button"
          aria-label="Flow actions"
          className="absolute top-2.5 right-2.5 flex size-8 items-center justify-center rounded-lg bg-canvas/70 text-fg opacity-0 backdrop-blur-md transition-opacity group-hover:opacity-100 hover:bg-canvas/90 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none data-[state=open]:opacity-100"
        >
          <Ellipsis className="size-4" />
        </button>
      </MenuTrigger>
      {/* Focus goes to the name field on Rename, not back to this button. */}
      <MenuContent align="end" onCloseAutoFocus={(event) => event.preventDefault()}>
        <MenuItem icon={<Pencil />} onSelect={onRename}>
          Rename
        </MenuItem>
        <MenuItem icon={<Copy />} onSelect={onDuplicate}>
          Duplicate
        </MenuItem>
        <MenuSeparator />
        <MenuItem
          icon={<Trash2 />}
          onSelect={() => {
            // The confirmation gives the focus back to what had it: this card's menu button.
            trigger.current?.focus();
            onDelete();
          }}
        >
          Delete
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}

// The "New Flow" tile: the size of a cover, a plus in the middle.
export function NewFlowTile({ onClick, disabled, children }: { onClick(): void; disabled: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`${coverBox} flex flex-col items-center justify-center gap-4 text-[15px] font-medium text-fg-muted transition-colors hover:bg-raised hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:opacity-60`}
    >
      <span className="flex size-12 items-center justify-center rounded-xl border border-line-strong bg-raised text-fg-muted">
        <Plus className="size-5" strokeWidth={1.6} />
      </span>
      {children}
    </button>
  );
}
