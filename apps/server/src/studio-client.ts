import {
  assetPathSchema,
  capabilitiesSchema,
  studioActionsSchema,
  studioEditStateSchema,
  studioJobSchema,
  studioLorasSchema,
  studioMusicStateSchema,
  studioProbeSchema,
  studioRenderStateSchema,
  studioVoiceStateSchema,
  type Capabilities,
  type ComposeBody,
  type StudioProbe,
  type StudioRequest,
} from '@spark-flow/core';
import { z } from 'zod';

// Only what the runner uses, so a change elsewhere in Studio's job (progress, title) cannot stall a run. Its times
// (Unix seconds on the Spark's clock) only time the run, so one missing or odd is dropped.
const moment = z.number().positive().nullish().catch(null);
const jobStateSchema = studioJobSchema.pick({ id: true, status: true, outputs: true, error: true }).extend({ created: moment, started: moment, finished: moment });
export type JobState = z.infer<typeof jobStateSchema>;
// One odd entry must not hide the others.
const listedSchema = z.array(z.looseObject({ id: z.string(), title: z.string().catch(''), status: z.string().catch('') }));

export type Refused = { ok: false; status: number; error: string };

export type StudioClient = {
  capabilities(): Promise<Capabilities>;
  // `title` is stored as the job's title, so the job can be found in `jobs()` if this answer is lost.
  submit(request: StudioRequest, title: string): Promise<{ ok: true; id: string } | Refused>;
  // Every job Studio holds (in memory, since it started).
  jobs(): Promise<{ id: string; title: string; status: string }[]>;
  // null: Studio does not know the job.
  job(id: string): Promise<JobState | null>;
  cancel(id: string): Promise<{ ok: true } | Refused>;
  // A file under `/files/`, e.g. a picture an LLM node is shown.
  file(path: string): Promise<{ type: string; data: ArrayBuffer }>;
  // Puts a file in Studio's uploads (`POST /api/upload`, as the page does); resolves with its path there.
  upload(file: Blob, name: string): Promise<string>;
  // What ffprobe says of a file under Studio's data folder. Throws Studio's reason when it cannot read it as media, or
  // that Studio is unreachable or slow, in words a node can show.
  probe(path: string): Promise<StudioProbe>;
  // Asks Studio to give back what its idle modules hold (see memory.ts): a fixed, empty request.
  releaseMemory(): Promise<{ ok: true } | Refused>;
  // The structured prompt Studio writes for a clip on reference pictures (`POST /api/compose`, see core's
  // compose.ts). Writes nothing in Studio. Throws when Studio is unreachable or answers unexpectedly.
  compose(body: ComposeBody): Promise<{ ok: true; prompt: string } | Refused>;
};

// The routes of requests that are not `POST /api/jobs` (see requestTargets).
const takeRoutes = { voice: '/api/voice/takes', music: '/api/music/takes' } as const;

// Studio's error body is `{ error }` (app/server.py errors() and malformed()); FastAPI's own is `{ detail }`, a
// message or for a request it could not read (422) a list of { loc, msg }.
const detailSchema = z.looseObject({
  error: z.string().optional(),
  detail: z
    .union([
      z.string(),
      z.array(z.looseObject({ loc: z.array(z.union([z.string(), z.number()])).optional(), msg: z.string() })),
    ])
    .optional(),
});

export async function refused(res: Response): Promise<Refused> {
  const body = detailSchema.safeParse(await res.json().catch(() => null)).data;
  const detail = body?.detail;
  const error =
    body?.error ??
    (typeof detail === 'string'
      ? detail
      : detail?.map(({ loc, msg }) => [loc?.slice(1).join('.'), msg].filter(Boolean).join(': ')).join('; '));
  return { ok: false, status: res.status, error: error || `Studio answered ${res.status}` };
}

const readTimeout = 15_000;
// A probe runs before a run is marked on its node, so it is kept short (see runner.ts).
const probeTimeout = 5_000;
// Studio checks a job's settings, and on a Spark its memory, before it answers a submit; until then the job is not
// in its list.
export const submitTimeout = 120_000;

// Server-side calls to Studio: no Origin, so Studio's write check passes. Network errors throw.
export function studioClient(studioUrl: string, fetchFn: typeof fetch): StudioClient {
  const call = (path: string, init: RequestInit = {}, timeout = readTimeout) =>
    fetchFn(`${studioUrl}${path}`, { ...init, redirect: 'manual', signal: AbortSignal.timeout(timeout) });
  const read = async <T>(path: string, schema: z.ZodType<T>): Promise<T> => {
    const res = await call(path);
    if (!res.ok) throw new Error(`Studio answered ${res.status} to GET ${path}`);
    return schema.parse(await res.json());
  };
  const post = (path: string, body: unknown, timeout?: number) =>
    call(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, timeout);

  return {
    async capabilities() {
      // Voice, music, actions and LoRAs are optional: their failure stops only those nodes (or looks).
      const optional = <T>(path: string, schema: z.ZodType<T>) =>
        read(path, schema).catch((error: unknown) => {
          console.error(`[studio] reading ${path} failed:`, error);
          return undefined;
        });
      const [state, edit, voice, music, actions, loras] = await Promise.all([
        read('/api/state', studioRenderStateSchema),
        read('/api/edit/state', studioEditStateSchema),
        optional('/api/voice/state', studioVoiceStateSchema),
        optional('/api/music/state', studioMusicStateSchema),
        optional('/api/actions', studioActionsSchema),
        optional('/api/loras', studioLorasSchema),
      ]);
      return capabilitiesSchema.parse({ state, edit, voice, music, actions, loras });
    },
    async submit({ target, kind, params }, title) {
      if (target === 'llm' || target === 'ltx' || target === 'tela' || target === 'frame' || target === 'trim') throw new Error(`a ${target} request does not go to Studio's queue`);
      const res =
        target === undefined
          ? await post('/api/jobs', { kind, params, title }, submitTimeout)
          : await post(takeRoutes[target], { ...params, title }, submitTimeout);
      return res.ok ? { ok: true, id: z.looseObject({ id: z.string() }).parse(await res.json()).id } : refused(res);
    },
    jobs: () => read('/api/jobs', listedSchema),
    async job(id) {
      const res = await call(`/api/jobs/${encodeURIComponent(id)}`);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`Studio answered ${res.status} for job ${id}`);
      return jobStateSchema.parse(await res.json());
    },
    async cancel(id) {
      const res = await post(`/api/jobs/${encodeURIComponent(id)}/cancel`, {});
      return res.ok ? { ok: true } : refused(res);
    },
    async file(path) {
      const res = await call(`/files/${path.split('/').map(encodeURIComponent).join('/')}`);
      if (!res.ok) throw new Error(`Studio answered ${res.status} for /files/${path}`);
      return { type: res.headers.get('content-type') ?? 'application/octet-stream', data: await res.arrayBuffer() };
    },
    async upload(file, name) {
      const body = new FormData();
      body.append('file', file, name);
      const res = await call('/api/upload', { method: 'POST', body }, submitTimeout);
      if (!res.ok) throw new Error(`Studio did not take the upload: ${(await refused(res)).error}`);
      return z.looseObject({ path: assetPathSchema }).parse(await res.json()).path;
    },
    async probe(path) {
      const res = await call(`/api/probe?path=${encodeURIComponent(path)}`, {}, probeTimeout).catch((error: unknown) => {
        const slow = error instanceof DOMException && error.name === 'TimeoutError';
        throw new Error(slow ? `Studio did not answer in ${probeTimeout / 1000} s` : 'Studio is unreachable', { cause: error });
      });
      if (!res.ok) throw new Error((await refused(res)).error);
      return studioProbeSchema.parse(await res.json());
    },
    async releaseMemory() {
      const res = await post('/api/memory/release', {}, 60_000);
      return res.ok ? { ok: true } : refused(res);
    },
    async compose(body) {
      const res = await post('/api/compose', body);
      return res.ok ? { ok: true, prompt: z.looseObject({ prompt: z.string().min(1) }).parse(await res.json()).prompt } : refused(res);
    },
  };
}
