import { useQuery } from '@tanstack/react-query';
import { ReactFlowProvider } from '@xyflow/react';
import { useEffect } from 'react';
import { Link } from 'wouter';
import { findFlow } from '../api/flows';
import { savesSettled, useAutosave } from '../flow/autosave';
import { useRunSync } from '../run/runs';
import { Canvas } from './Canvas';
import { useCanvas } from './store';

const action = 'rounded-md px-3 py-1.5 font-medium focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none';

// The flow `id` on the canvas. It is read from the server on every visit, after the last save of the flow left
// before (gcTime 0: no cached copy). Leaving saves what is pending and stops reading runs.
export function CanvasPage({ id }: { id: string }) {
  const opened = useQuery({
    queryKey: ['flow', id],
    queryFn: async () => {
      // This flow's own save, if the user left it with changes not yet stored.
      await savesSettled(id);
      return findFlow(id);
    },
    gcTime: 0,
    staleTime: Infinity,
    retry: 1,
  });
  const shown = useCanvas((state) => state.meta?.id === id);
  useAutosave();
  useRunSync();

  useEffect(() => {
    if (opened.data) useCanvas.getState().load(opened.data);
  }, [opened.data]);

  if (opened.isError || opened.data === null) {
    return (
      <main className="flex h-full flex-col items-center justify-center gap-4 text-sm">
        <p className="text-fg">{opened.isError ? `Could not open the flow: ${opened.error.message}` : 'There is no flow here. It may have been deleted.'}</p>
        <div className="flex gap-2">
          {opened.isError && (
            <button type="button" onClick={() => void opened.refetch()} className={`${action} bg-light text-on-light`}>
              Try again
            </button>
          )}
          <Link href="/flows" className={`${action} ${opened.isError ? 'text-fg hover:bg-hover' : 'bg-light text-on-light'}`}>
            All flows
          </Link>
          <Link href="/" className={`${action} text-fg hover:bg-hover`}>
            Home
          </Link>
        </div>
      </main>
    );
  }
  if (opened.data === undefined || !shown) {
    return <main className="flex h-full items-center justify-center text-sm text-fg-subtle">Opening your flow…</main>;
  }
  return (
    <ReactFlowProvider>
      <Canvas />
    </ReactFlowProvider>
  );
}
