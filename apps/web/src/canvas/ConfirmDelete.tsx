import { useEffect, useRef } from 'react';
import { cancelDeletion, confirmDeletion, useDeletion } from './deletion';

const button =
  'h-8 rounded-lg px-3 text-[13px] font-medium focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none';

// Asks before deleting nodes whose runs go with them. Cancel has the focus; Escape cancels.
export function ConfirmDelete() {
  const pending = useDeletion((state) => state.pending);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => cancel.current?.focus(), [pending]);
  if (pending === null) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onMouseDown={cancelDeletion}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-delete-title"
        aria-describedby="confirm-delete-detail"
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === 'Escape') cancelDeletion();
        }}
        className="w-80 rounded-xl border border-line bg-raised p-4 text-sm shadow-float"
      >
        <h2 id="confirm-delete-title" className="font-medium text-fg">
          {pending.title}
        </h2>
        <p id="confirm-delete-detail" className="mt-1.5 text-[13px] text-fg-muted">
          {pending.detail}
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <button ref={cancel} type="button" onClick={cancelDeletion} className={`${button} text-fg hover:bg-hover`}>
            Cancel
          </button>
          <button type="button" onClick={confirmDeletion} className={`${button} bg-danger text-on-light hover:opacity-90`}>
            Delete
          </button>
        </div>
      </div>
    </div>
  );
}
