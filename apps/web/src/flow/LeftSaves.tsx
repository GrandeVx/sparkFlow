import { CircleAlert, LoaderCircle, X } from 'lucide-react';
import { dismissLeftSave, useLeftSaves } from './autosave';

// Bottom left on every page: changes to a flow the user left that are still being saved, or that could not be.
export function LeftSaves() {
  const saves = Object.entries(useLeftSaves((state) => state.saves));
  if (saves.length === 0) return null;
  return (
    <div role="status" className="fixed bottom-4 left-4 z-50 flex w-80 flex-col gap-2">
      {saves.map(([id, save]) => (
        <div key={id} className="flex items-start gap-2.5 rounded-xl border border-line bg-raised p-3 text-[13px] shadow-float">
          {save.state === 'retrying' ? (
            <LoaderCircle className="mt-0.5 size-4 shrink-0 animate-spin text-fg-muted" strokeWidth={1.75} />
          ) : (
            <CircleAlert className="mt-0.5 size-4 shrink-0 text-danger" strokeWidth={1.75} />
          )}
          <p className="min-w-0 flex-1 text-fg">
            {save.state === 'retrying'
              ? `Saving your last changes to ${save.name}: the server does not answer, trying again.`
              : `Your last changes to ${save.name} were not saved: ${save.error ?? 'the server refused them'}.`}
          </p>
          {save.state === 'failed' && (
            <button
              type="button"
              aria-label="Dismiss"
              onClick={() => dismissLeftSave(id)}
              className="rounded-md p-0.5 text-fg-subtle hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none"
            >
              <X className="size-4" />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
