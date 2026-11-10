import { studioStateSchema } from '@spark-flow/core';
import { useQuery } from '@tanstack/react-query';

async function fetchStudioState() {
  const res = await fetch('/api/state');
  if (!res.ok) throw new Error(`Studio state request failed (${res.status})`);
  return studioStateSchema.parse(await res.json());
}

export function App() {
  const state = useQuery({ queryKey: ['studio', 'state'], queryFn: fetchStudioState });

  return (
    <main className="flex min-h-screen items-center justify-center bg-neutral-950 font-sans text-neutral-200">
      {state.isPending && <p className="text-neutral-500">Connecting to Studio…</p>}
      {state.isError && <p className="text-red-400">Could not reach Studio: {state.error.message}</p>}
      {state.isSuccess && (
        <div className="text-center">
          <p className="text-lg">{state.data.platform_label}</p>
          <p className="text-sm text-neutral-500">Studio {state.data.version}</p>
        </div>
      )}
    </main>
  );
}
