import {
  capabilitiesSchema,
  studioEditStateSchema,
  studioJobSchema,
  studioRenderStateSchema,
  type Capabilities,
  type StudioRequest,
} from '@spark-flow/core';
import { z } from 'zod';

// Only what the runner uses, so a change elsewhere in Studio's job (progress, title) cannot stall a run.
const jobStateSchema = studioJobSchema.pick({ id: true, status: true, outputs: true, error: true });
export type JobState = z.infer<typeof jobStateSchema>;
// One odd entry must not hide the others.
const listedSchema = z.array(z.looseObject({ id: z.string(), title: z.string().catch('') }));

export type Refused = { ok: false; status: number; error: string };

export type StudioClient = {
  capabilities(): Promise<Capabilities>;
  // `title` is stored as the job's title, so the job can be found in `jobs()` if this answer is lost.
  submit(request: StudioRequest, title: string): Promise<{ ok: true; id: string } | Refused>;
  // Every job Studio holds (in memory, since it started).
  jobs(): Promise<{ id: string; title: string }[]>;
  // null: Studio does not know the job.
  job(id: string): Promise<JobState | null>;
  cancel(id: string): Promise<{ ok: true } | Refused>;
};

// FastAPI's error body: a message, or for a request it could not read (422) a list of { loc, msg }.
const detailSchema = z.looseObject({
  detail: z.union([
    z.string(),
    z.array(z.looseObject({ loc: z.array(z.union([z.string(), z.number()])).optional(), msg: z.string() })),
  ]),
});

async function refused(res: Response): Promise<Refused> {
  const detail = detailSchema.safeParse(await res.json().catch(() => null)).data?.detail;
  const error =
    typeof detail === 'string'
      ? detail
      : detail?.map(({ loc, msg }) => [loc?.slice(1).join('.'), msg].filter(Boolean).join(': ')).join('; ');
  return { ok: false, status: res.status, error: error || `Studio answered ${res.status}` };
}

const readTimeout = 15_000;
// Studio checks a job's settings, and on a Spark its memory, before it answers a submit.
const submitTimeout = 120_000;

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
      const [state, edit] = await Promise.all([
        read('/api/state', studioRenderStateSchema),
        read('/api/edit/state', studioEditStateSchema),
      ]);
      return capabilitiesSchema.parse({ state, edit });
    },
    async submit(request, title) {
      const res = await post('/api/jobs', { ...request, title }, submitTimeout);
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
  };
}
