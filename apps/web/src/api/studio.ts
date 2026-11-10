import {
  capabilitiesSchema,
  studioDiscoverSchema,
  studioJobViewSchema,
  type Capabilities,
  type StudioDiscover,
  type StudioJobView,
} from '@spark-flow/core';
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

// Every model file Studio knows of, found or not; undefined until it answers.
export function useDiscover(): StudioDiscover | undefined {
  return useQuery({
    queryKey: ['studio', 'discover'],
    queryFn: async () => studioDiscoverSchema.parse(await get('/api/discover')),
    staleTime: 5 * 60_000,
  }).data;
}

// A running job as Studio shows it: progress and live preview. Polled while `jobId` is set.
export function useJob(jobId: string | undefined): StudioJobView | undefined {
  return useQuery({
    queryKey: ['studio', 'job', jobId],
    queryFn: async () => studioJobViewSchema.parse(await get(`/api/jobs/${encodeURIComponent(jobId ?? '')}`)),
    enabled: jobId !== undefined,
    refetchInterval: 1500,
    retry: false,
  }).data;
}

export const fileUrl = (path: string) => `/files/${path.split('/').map(encodeURIComponent).join('/')}`;
