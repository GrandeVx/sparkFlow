import { z } from 'zod';

// Tolerant readers for Studio responses: we name the fields we use, unknown keys pass through.

export const studioStateSchema = z.looseObject({
  version: z.string(),
  platform: z.string(),
  platform_label: z.string(),
});
export type StudioState = z.infer<typeof studioStateSchema>;

export const studioJobSchema = z.looseObject({
  id: z.string(),
  kind: z.string(),
  status: z.string(),
  title: z.string(),
  // Paths relative to Studio's data folder, served at `/files/<path>`.
  outputs: z.array(z.string()),
  progress: z.looseObject({ stage: z.string(), at: z.number(), of: z.number() }).nullable(),
  error: z.string().nullable(),
  created: z.number(),
  started: z.number().nullable(),
  finished: z.number().nullable(),
});
export type StudioJob = z.infer<typeof studioJobSchema>;
