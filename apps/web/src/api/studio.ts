import {
  capabilitiesSchema,
  llmProviderViewSchema,
  studioDiscoverSchema,
  studioJobViewSchema,
  type Capabilities,
  type LlmProviderView,
  type StudioDiscover,
  type StudioJobView,
} from '@spark-flow/core';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

async function get(url: string): Promise<unknown> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} failed (${res.status})`);
  return res.json();
}

// Voice and music are optional: without them only those nodes cannot run.
const optional = (url: string) =>
  get(url).catch((error: unknown) => {
    console.error(`[studio] reading ${url} failed:`, error);
    return undefined;
  });

async function fetchCapabilities(): Promise<Capabilities> {
  const [state, edit, voice, music] = await Promise.all([
    get('/api/state'),
    get('/api/edit/state'),
    optional('/api/voice/state'),
    optional('/api/music/state'),
  ]);
  return capabilitiesSchema.parse({ state, edit, voice, music });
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
// An LLM run has no Studio job (its id starts with `llm-`): nothing is polled for it.
export function useJob(jobId: string | undefined): StudioJobView | undefined {
  return useQuery({
    queryKey: ['studio', 'job', jobId],
    queryFn: async () => studioJobViewSchema.parse(await get(`/api/jobs/${encodeURIComponent(jobId ?? '')}`)),
    enabled: jobId !== undefined && !jobId.startsWith('llm-'),
    refetchInterval: 1500,
    retry: false,
  }).data;
}

// The configured LLMs and whether each answers now; read again every half minute, so a started one shows up.
export function useLlmProviders(): LlmProviderView[] | undefined {
  return useQuery({
    queryKey: ['llm', 'providers'],
    queryFn: async () => z.array(llmProviderViewSchema).parse(await get('/app-api/llm/providers')),
    refetchInterval: 30_000,
  }).data;
}

export const fileUrl = (path: string) => `/files/${path.split('/').map(encodeURIComponent).join('/')}`;
