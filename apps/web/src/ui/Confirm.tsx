import { useEffect, useRef, type KeyboardEvent } from 'react';

const button =
  'h-8 rounded-lg px-3 text-[13px] font-medium focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:opacity-50';

// Asks before an action that cannot be undone. Cancel has the focus, Tab stays inside, Escape or a click outside
// cancels; on close the focus goes back where it was.
// `danger`: the action destroys something (red); otherwise it is the light button.
export function Confirm({
  title,
  detail,
  action,
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}: {
  title: string;
  detail: string;
  action: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const before = document.activeElement;
    // A frame later: a menu that opened this dialog holds the focus until it closes.
    const frame = requestAnimationFrame(() => cancel.current?.focus());
    return () => {
      cancelAnimationFrame(frame);
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);
  // Tab and Shift+Tab go from one button to the other, never out of the dialog.
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') onCancel();
    if (event.key !== 'Tab') return;
    event.preventDefault();
    (document.activeElement === cancel.current ? confirm : cancel).current?.focus();
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onMouseDown={onCancel}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-detail"
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={onKeyDown}
        className="w-80 rounded-xl border border-line bg-raised p-4 text-sm shadow-float"
      >
        <h2 id="confirm-title" className="font-medium text-fg">
          {title}
        </h2>
        <p id="confirm-detail" className="mt-1.5 text-[13px] text-fg-muted">
          {detail}
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <button ref={cancel} type="button" onClick={onCancel} className={`${button} text-fg hover:bg-hover`}>
            Cancel
          </button>
          <button
            ref={confirm}
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`${button} ${danger ? 'bg-danger' : 'bg-light'} text-on-light hover:opacity-90`}
          >
            {action}
          </button>
        </div>
      </div>
    </div>
  );
}
