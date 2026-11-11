import { useEffect, useRef } from 'react';

const button =
  'h-8 rounded-lg px-3 text-[13px] font-medium focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:opacity-50';

// Asks before an action that cannot be undone. Cancel has the focus; Escape or a click outside cancels.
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
  useEffect(() => {
    cancel.current?.focus();
  }, [title]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onMouseDown={onCancel}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-detail"
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onCancel();
        }}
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
