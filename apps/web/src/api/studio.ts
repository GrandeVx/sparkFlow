import {
  capabilitiesSchema,
  engineJobSchema,
  limiter,
  llmProviderViewSchema,
  ownMediaName,
  studioDiscoverSchema,
  studioJobSchema,
  studioJobViewSchema,
  studioLoraGroupsSchema,
  studioMemorySchema,
  studioProbeSchema,
  studioSoundStateSchema,
  telemetryHistorySchema,
  videoEngineViewSchema,
  type Capabilities,
  type EngineJob,
  type LlmProviderView,
  type StudioDiscover,
  type StudioJobView,
  type StudioProbe,
  type VideoEngineView,
} from '@spark-flow/core';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';

async function get(url: string): Promise<unknown> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} failed (${res.status})`);
  return res.json();
}

// Voice, music, actions and LoRAs are optional: without them only those nodes (or looks) cannot run.
const optional = (url: string) =>
  get(url).catch((error: unknown) => {
    console.error(`[studio] reading ${url} failed:`, error);
    return undefined;
  });

async function fetchCapabilities(): Promise<Capabilities> {
  const [state, edit, voice, music, actions, loras] = await Promise.all([
    get('/api/state'),
    get('/api/edit/state'),
    optional('/api/voice/state'),
    optional('/api/music/state'),
    optional('/api/actions'),
    optional('/api/loras'),
  ]);
  return capabilitiesSchema.parse({ state, edit, voice, music, actions, loras });
}

export const capabilitiesQuery = { queryKey: ['studio', 'capabilities'], queryFn: fetchCapabilities, staleTime: 60_000 };
export const discoverQuery = {
  queryKey: ['studio', 'discover'],
  queryFn: async (): Promise<StudioDiscover> => studioDiscoverSchema.parse(await get('/api/discover')),
  staleTime: 5 * 60_000,
};

// What Studio can do right now; undefined until it answers.
export function useCapabilities(): Capabilities | undefined {
  return useQuery(capabilitiesQuery).data;
}

// Every model file Studio knows of, found or not; undefined until it answers.
export function useDiscover(): StudioDiscover | undefined {
  return useQuery(discoverQuery).data;
}

// A running job as Studio shows it: progress and live preview. Polled while `jobId` is set.
// An LLM, engine, frame or trim run has no Studio job (its id starts with `llm-`, `ltx-`, `frame-` or `trim-`): nothing is
// polled for it.
export function useJob(jobId: string | undefined): StudioJobView | undefined {
  return useQuery({
    queryKey: ['studio', 'job', jobId],
    queryFn: async () => studioJobViewSchema.parse(await get(`/api/jobs/${encodeURIComponent(jobId ?? '')}`)),
    enabled: jobId !== undefined && !/^(llm|ltx|frame|trim)-/.test(jobId),
    refetchInterval: 1500,
    retry: false,
  }).data;
}

export const llmProvidersKey = ['llm', 'providers'];
const changing = (providers: readonly LlmProviderView[] | undefined) =>
  providers?.some((one) => one.service?.state === 'starting' || one.service?.state === 'stopping') === true;

// The configured LLMs and whether each answers now; read again every half minute, so a started one shows up, and
// every 3 s while one the server starts or stops is on its way.
export function useLlmProviders(): LlmProviderView[] | undefined {
  return useQuery({
    queryKey: llmProvidersKey,
    queryFn: async () => z.array(llmProviderViewSchema).parse(await get('/app-api/llm/providers')),
    refetchInterval: (query) => (changing(query.state.data) ? 3000 : 30_000),
  }).data;
}

export const videoEnginesKey = ['engines'];

// The video engines of our server (LTX-2.5) and their state; read as often as the LLMs.
export function useVideoEngines(): VideoEngineView[] | undefined {
  return useQuery({
    queryKey: videoEnginesKey,
    queryFn: async () => z.array(videoEngineViewSchema).parse(await get('/app-api/engines')),
    refetchInterval: (query) => (query.state.data?.some((one) => one.service.state === 'starting' || one.service.state === 'stopping') ? 3000 : 30_000),
  }).data;
}

// Where an engine's run is (queued, running, ...), polled while `jobId` is set.
export function useEngineJob(engineId: string | undefined, jobId: string | undefined): EngineJob | undefined {
  return useQuery({
    queryKey: ['engines', engineId, 'job', jobId],
    queryFn: async () => engineJobSchema.parse(await get(`/app-api/engines/${encodeURIComponent(engineId ?? '')}/jobs/${encodeURIComponent(jobId ?? '')}`)),
    enabled: engineId !== undefined && jobId !== undefined,
    refetchInterval: 2000,
    retry: false,
  }).data;
}

// Four probes at a time, whatever asks for them.
const probing = limiter(4);
const probeUrl = (path: string) => {
  const own = ownMediaName(path);
  return own === null ? `/api/probe?path=${encodeURIComponent(path)}` : `/app-api/media/${own}/probe`;
};

// What ffprobe says of each file, by path; a file not read yet, or that Studio cannot read, is absent. A path names
// one file for good (Studio writes each output once), so the answer is kept. A path asked twice is read once. Our
// own files are probed by our server, as Studio cannot read them.
export function useProbes(asked: readonly string[]): Record<string, StudioProbe> {
  const paths = [...new Set(asked)];
  return useQueries({
    queries: paths.map((path) => ({
      queryKey: ['studio', 'probe', path],
      queryFn: () => probing(async () => studioProbeSchema.parse(await get(probeUrl(path)))),
      staleTime: Infinity,
      retry: false,
    })),
    combine: (results) => Object.fromEntries(results.flatMap((result, i) => (result.data && paths[i] ? [[paths[i], result.data]] : []))),
  });
}

// Where the page reads a file: Studio's under /files/, our server's own (a mixed Composition) under /app-api/media/.
export function fileUrl(path: string): string {
  const own = ownMediaName(path);
  return own === null ? `/files/${path.split('/').map(encodeURIComponent).join('/')}` : `/app-api/media/${own}`;
}

// The last samples of GPU load, memory, temperature and power, one every 10 s; read again as often.
export const useTelemetryHistory = () =>
  useQuery({
    queryKey: ['studio', 'telemetry-history'],
    queryFn: async () => telemetryHistorySchema.parse(await get('/api/telemetry/history')),
    refetchInterval: 10_000,
  });

// Studio's modules in memory and the largest other programs.
export const useMemory = () =>
  useQuery({ queryKey: ['studio', 'memory'], queryFn: async () => studioMemorySchema.parse(await get('/api/memory')), refetchInterval: 5000 });

// Studio's recent jobs with their titles, newest first; one it cannot read is left out.
export const useStudioJobs = () =>
  useQuery({
    queryKey: ['studio', 'jobs'],
    queryFn: async () => z.array(z.unknown()).parse(await get('/api/jobs')).flatMap((job) => studioJobSchema.safeParse(job).data ?? []),
    refetchInterval: 3000,
  });

// Free and total disk, as Studio measures its data folder.
export const useStorage = () =>
  useQuery({
    queryKey: ['studio', 'storage'],
    queryFn: async () =>
      z.looseObject({ free_gb: z.number().nullish(), total_gb: z.number().nullish(), used_pct: z.number().nullish() }).parse(await get('/api/storage')),
    refetchInterval: 60_000,
  });

// How long Studio expects a clip to take, in seconds, for `body` (see core's estimateBody); null when it measured
// none, undefined until it answers or without a body.
export function useEstimate(body: Record<string, string | number | boolean> | null): number | null | undefined {
  return useQuery({
    queryKey: ['studio', 'estimate', body],
    queryFn: async () => {
      const res = await fetch('/api/estimate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error(`/api/estimate failed (${res.status})`);
      return z.looseObject({ seconds: z.number().positive().nullish().catch(null) }).parse(await res.json()).seconds ?? null;
    },
    enabled: body !== null,
    staleTime: 5 * 60_000,
    retry: false,
  }).data;
}

// The LoRA hub's groups, which the looks picker shows; undefined until Studio answers.
export const useLoraGroups = () =>
  useQuery({ queryKey: ['studio', 'lora-groups'], queryFn: async () => studioLoraGroupsSchema.parse(await get('/api/loras/groups')), staleTime: 5 * 60_000 }).data;

// Sound effects and foley: ready or why not, and their licences.
export const useSoundState = () =>
  useQuery({ queryKey: ['studio', 'sound'], queryFn: async () => studioSoundStateSchema.parse(await get('/api/sound/state')), staleTime: 60_000 });

// Asks Studio, through our server's fixed route, to give back what its idle modules hold. It never touches what a
// running job uses.
export function useReleaseMemory() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const res = await fetch('/app-api/memory/release', { method: 'POST' });
      if (!res.ok) throw new Error(`The release failed (${res.status})`);
    },
    onSettled: () => client.invalidateQueries({ queryKey: ['studio', 'memory'] }),
  });
}
