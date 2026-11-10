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

const modelSchema = z.looseObject({ id: z.string(), label: z.string(), note: z.string() });
const sizeSchema = z.tuple([z.number().int(), z.number().int()]);
const limitSchema = z.number().int().min(0);

// What the Image and Video nodes read from `/api/state` (app/server.py `state()`).
export const studioRenderStateSchema = studioStateSchema.extend({
  // `start` is the size a picture is made at for that preset (SCOUT_SIZES).
  presets: z.record(z.string(), z.looseObject({ label: z.string(), size: sizeSchema, start: sizeSchema })),
  qualities: z.record(z.string(), z.string()),
  // seconds -> frames
  durations: z.record(z.string(), z.number().int()),
  image_models: z.array(modelSchema),
  last_frame: z.boolean(),
  ref2va: z.boolean(),
  ref_media: z.boolean(),
  reference_limit: limitSchema,
  reference_video_limit: limitSchema,
  reference_audio_limit: limitSchema,
  reference_total: limitSchema,
});

// `GET /api/edit/state` (app/picture_edit.py): the models an edit can use and how many pictures it takes in all.
export const studioEditStateSchema = z.looseObject({
  ready: z.boolean(),
  why: z.string(),
  models: z.array(modelSchema),
  pictures: limitSchema,
});

export const capabilitiesSchema = z.object({ state: studioRenderStateSchema, edit: studioEditStateSchema });
export type Capabilities = z.infer<typeof capabilitiesSchema>;

// The body of `POST /api/jobs`, as we send it and record it.
export const studioRequestSchema = z.object({ kind: z.string().min(1), params: z.record(z.string(), z.json()) });
export type StudioRequest = z.infer<typeof studioRequestSchema>;
