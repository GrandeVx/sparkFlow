import { z } from 'zod';
import { idSchema } from './ids';
import { commandSchema, llmServiceSchema, rootUrlSchema, unitSchema } from './llm';

// A video engine beside Studio that the server starts and stops, from the server's config file: LTX-2.5 in its own
// ComfyUI (ltx.ts). `health`: a path that answers once it has started. It needs the Spark's memory that Studio and
// the LLM use, so the server runs one of them at a time (apps/server services/service.ts).
export const videoEngineSchema = z.object({
  id: idSchema,
  label: z.string().min(1),
  baseUrl: rootUrlSchema,
  health: z.string().regex(/^\/[A-Za-z0-9_./-]*$/, 'a health path starts with /'),
  start: commandSchema,
  stop: commandSchema,
  // How long a start may take until the engine answers.
  startTimeoutSec: z.number().int().min(10).max(4 * 3600).optional(),
  // The systemd unit `start` runs. While it is active or activating, the engine counts as loaded whatever its health
  // answers: ComfyUI loads its models on the first run, not at start, and a slow answer does not free them.
  unit: unitSchema.optional(),
});
export type VideoEngine = z.infer<typeof videoEngineSchema>;

// `GET /app-api/engines`: each engine, whether it answers now and its service's state.
export const videoEngineViewSchema = z.object({ id: idSchema, label: z.string(), reachable: z.boolean(), service: llmServiceSchema });
export type VideoEngineView = z.infer<typeof videoEngineViewSchema>;

// The engine a Video node runs on instead of Studio: the one its engine param (`quality`) names, if any.
export function videoEngineOf<T extends { id: string }>(params: Readonly<Record<string, unknown>>, engines: readonly T[] | undefined): T | undefined {
  return engines?.find((one) => one.id === params['quality']);
}

// `GET /app-api/engines/:id/jobs/:jobId`: where an engine's run is.
export const engineJobSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('queued'), ahead: z.number().int().min(0) }),
  z.object({ state: z.enum(['running', 'done', 'unknown']) }),
]);
export type EngineJob = z.infer<typeof engineJobSchema>;
