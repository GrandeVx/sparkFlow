import { X } from 'lucide-react';
import { dismissError } from '../run/runs';

// Why the server refused the node's last run or cancel, under the card's content.
export function RunError({ id, error }: { id: string; error: string | undefined }) {
  if (error === undefined) return null;
  return (
    <div role="alert" className="flex items-start gap-2 border-t border-line px-4 py-2.5 text-[13px] text-danger">
      <span className="flex-1 select-text">{error}</span>
      <button type="button" aria-label="Dismiss" onClick={() => dismissError(id)} className="nodrag mt-0.5 text-fg-subtle hover:text-fg">
        <X className="size-3.5" />
      </button>
    </div>
  );
}
