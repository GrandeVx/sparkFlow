import { capabilitiesSchema, type Capabilities } from '@spark-flow/core';
import { useQuery } from '@tanstack/react-query';

async function get(url: string): Promise<unknown> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} failed (${res.status})`);
  return res.json();
}

async function fetchCapabilities(): Promise<Capabilities> {
  const [state, edit] = await Promise.all([get('/api/state'), get('/api/edit/state')]);
  return capabilitiesSchema.parse({ state, edit });
}

// What Studio can do right now; undefined until it answers.
export function useCapabilities(): Capabilities | undefined {
  return useQuery({ queryKey: ['studio', 'capabilities'], queryFn: fetchCapabilities, staleTime: 60_000 }).data;
}
