import { useQuery } from '@tanstack/react-query';
import { ReactFlowProvider } from '@xyflow/react';
import { useEffect } from 'react';
import { openLatestFlow } from './api/flows';
import { Canvas } from './canvas/Canvas';
import { useCanvas } from './canvas/store';
import { useAutosave } from './flow/autosave';
import { useRunSync } from './run/runs';
import { useStudioEvents } from './status/live';

export function App() {
  const opened = useQuery({ queryKey: ['flow', 'latest'], queryFn: openLatestFlow, staleTime: Infinity, retry: 1 });
  const flowId = useCanvas((state) => state.meta?.id);
  useAutosave();
  useRunSync();
  useStudioEvents();

  useEffect(() => {
    if (opened.data) useCanvas.getState().load(opened.data);
  }, [opened.data]);

  if (opened.isError) {
    return (
      <main className="flex h-full flex-col items-center justify-center gap-3 text-sm">
        <p className="text-fg">Could not open a flow: {opened.error.message}</p>
        <button type="button" onClick={() => void opened.refetch()} className="rounded-md bg-light px-3 py-1.5 font-medium text-on-light">
          Try again
        </button>
      </main>
    );
  }
  if (flowId === undefined) return <main className="flex h-full items-center justify-center text-sm text-fg-subtle">Opening your flow…</main>;
  return (
    <ReactFlowProvider>
      <Canvas key={flowId} />
    </ReactFlowProvider>
  );
}
