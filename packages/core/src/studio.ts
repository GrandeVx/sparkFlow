import { z } from 'zod';
import { assetPathSchema } from './assets';
import { mixSchema } from './mix';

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
  // A clip's own size and passes (app/server.py custom()): `sides` [lowest, highest] of each side (multiples of 32),
  // `pixels` the most in all, `steps` [fewest, most] passes. Absent on a Studio without them: no size is offered.
  custom: z
    .looseObject({ sides: z.tuple([z.number().int(), z.number().int()]), pixels: z.number().int().positive(), steps: z.tuple([z.number().int(), z.number().int()]) })
    .optional()
    .catch(undefined),
});

// `GET /api/edit/state` (app/picture_edit.py): the models an edit can use and how many pictures it takes in all.
export const studioEditStateSchema = z.looseObject({
  ready: z.boolean(),
  why: z.string(),
  models: z.array(modelSchema),
  pictures: limitSchema,
  // Qwen-Image 2.1's 40-step base model is installed, which an edit runs for `image_model: "qwen-full"`.
  base: z.boolean().default(false),
  // The image LoRA an edit needs to turn the camera (`angles`), and the directions it takes.
  angle_lora: z.string().optional().catch(undefined),
  directions: z.array(z.looseObject({ id: z.string() })).optional().catch(undefined),
});

// A numeric setting's [lowest, highest].
const rangeSchema = z.tuple([z.number(), z.number()]);
const samplingSchema = { defaults: z.record(z.string(), z.number()), ranges: z.record(z.string(), rangeSchema) };

// `GET /api/voice/state` (app/voice.py state()): Fish Audio Drama 3, its sampling settings and limits.
export const studioVoiceStateSchema = z.looseObject({
  available: z.boolean(),
  why: z.string(),
  label: z.string(),
  ...samplingSchema,
  text_limit: limitSchema,
  // The length of a reference clip to clone a voice from, in seconds.
  reference_seconds: rangeSchema,
  licence: z.string().optional().catch(undefined),
});
export type StudioVoiceState = z.infer<typeof studioVoiceStateSchema>;

// One song engine in `GET /api/music/state` (app/music.py engine_state()). YuE2 has no sampling settings.
export const studioMusicEngineSchema = z.looseObject({
  available: z.boolean(),
  why: z.string(),
  ...samplingSchema,
  seconds: rangeSchema,
  caption_limit: limitSchema,
  lyrics_limit: limitSchema,
  // The model's name ("MiniMax-Music3") and its licence, in Studio's words.
  credit: z.string().optional().catch(undefined),
  licence: z.string().optional().catch(undefined),
});
// `GET /api/music/state` (app/music.py state()): `engine` is the one a song that names none gets.
export const studioMusicStateSchema = z.looseObject({
  engine: z.string(),
  engine_names: z.record(z.string(), z.string()),
  engines: z.record(z.string(), studioMusicEngineSchema),
  // How loud a song is laid under a clip, and how far it is lowered under dialogue, in dB (app/music.py MUSIC_DB,
  // DUCK_DB): a Composition's song track starts at the first and is ducked by the second.
  music_db: z.number().optional().catch(undefined),
  duck_db: z.number().min(0).max(30).optional().catch(undefined),
});
export type StudioMusicState = z.infer<typeof studioMusicStateSchema>;

// `GET /api/actions` (app/actions.py state()): the Library's actions, each ready or why not. We read the upscale's
// two methods: H3 (the "Video Upscaler LoRA", to one of `megapixels`, `megapixel` its default) and ReCaVSR.
export const studioActionsSchema = z.looseObject({
  upscale: z
    .looseObject({
      ready: z.boolean(),
      why: z.string(),
      lora_name: z.string().nullish().catch(null),
      // H3's sizes; ReCaVSR needs neither, so one missing must not drop the entry.
      megapixels: z.array(z.number().positive()).catch([]),
      megapixel: z.number().nullish().catch(null),
      // Absent on a Studio without ReCaVSR.
      recavsr_ready: z.boolean().catch(false),
      recavsr_why: z.string().catch(''),
    })
    .optional()
    .catch(undefined),
});
export type StudioActions = z.infer<typeof studioActionsSchema>;

const text = z.string().nullish().catch(null);
// One recipe of `GET /api/loras` (app/loras.py public()). `target` "image" is for the picture model; absent, a clip.
// `needs`: what the clip needs ("text", "first-last", "image", "reference", "source-video", "action"). `range`: the
// strengths its author advises; `styles`: a label for each phrase the server adds to the prompt with the trigger.
// `same_first_last`: Studio's page gives the first frame again as the last.
export const studioLoraSchema = z.looseObject({
  id: z.string(),
  name: z.string(),
  category: z.array(z.string()).catch([]),
  base: text,
  target: text,
  status: z.string().catch(''),
  installed: z.boolean().catch(false),
  usable: z.boolean().catch(false),
  trigger: text,
  styles: z.record(z.string(), z.string()).catch({}),
  strength: z.number().catch(1),
  range: z.tuple([z.number(), z.number()]).nullish().catch(null),
  needs: z.string().catch(''),
  prompt: text,
  author: text,
  licence: text,
  notes: text,
  same_first_last: z.boolean().catch(false),
});
export type StudioLora = z.infer<typeof studioLoraSchema>;
// One odd recipe must not hide the others.
export const studioLorasSchema = z
  .array(z.unknown())
  .transform((items) => items.flatMap((item) => studioLoraSchema.safeParse(item).data ?? []));
// `GET /api/loras/groups`: the hub's groups, which recipes name in `category`.
export const studioLoraGroupsSchema = z
  .array(z.unknown())
  .transform((items) => items.flatMap((item) => z.looseObject({ id: z.string(), name: z.string() }).safeParse(item).data ?? []));

// `voice`, `music`, `actions` and `loras` are read only where they are used; absent, those nodes (or looks) do not run.
export const capabilitiesSchema = z.object({
  state: studioRenderStateSchema,
  edit: studioEditStateSchema,
  voice: studioVoiceStateSchema.optional(),
  music: studioMusicStateSchema.optional(),
  actions: studioActionsSchema.optional(),
  loras: studioLorasSchema.optional(),
});
export type Capabilities = z.infer<typeof capabilitiesSchema>;

// Where a request goes. Absent: Studio's queue, `POST /api/jobs` with `{ kind, params, title }`. `voice` and `music`:
// `POST /api/voice/takes` and `POST /api/music/takes`, with the params and the title as the body (app/voice.py and
// app/music.py render()); Studio queues them as jobs of that kind. `llm`: the configured LLM provider, `ltx`: a video
// engine of ours (engines.ts), not Studio. `frame`: a still taken from a clip (frame.ts), by Studio's `POST /api/frame`
// (no job) or by our own ffmpeg. `trim`: a part of a clip or a sound (trim.ts), cut by our own ffmpeg.
export const requestTargets = ['voice', 'music', 'llm', 'ltx', 'tela', 'frame', 'trim'] as const;

// A request as we send it and record it. `mix`: a Composition's sound, made by our server after Studio's export
// (never sent to Studio).
export const studioRequestSchema = z.object({
  kind: z.string().min(1),
  params: z.record(z.string(), z.json()),
  target: z.enum(requestTargets).optional(),
  mix: mixSchema.optional(),
});
export type StudioRequest = z.infer<typeof studioRequestSchema>;

// `GET /api/jobs/:id` as the browser reads it while a node runs (app/server.py public()). `preview` is the newest
// pass's picture under /files/, while a job that asked for one runs on a Spark; `preview_at` changes with it.
export const studioJobViewSchema = studioJobSchema.extend({
  // Becomes a /files URL in the page: a path outside Studio's data folder is dropped, not followed.
  preview: assetPathSchema.nullish().catch(null),
  preview_at: z.number().nullish(),
});
export type StudioJobView = z.infer<typeof studioJobViewSchema>;

// The `jobs` event of `GET /api/events` (app/telemetry.py compact()): the newest 50 jobs, newest first.
export const studioJobListSchema = z.array(
  z.looseObject({ id: z.string(), status: z.string(), progress: studioJobSchema.shape.progress.catch(null) }),
);
export type StudioJobList = z.infer<typeof studioJobListSchema>;

const reading = z.number().nullish();
// The `telemetry` event of `GET /api/events` and `GET /api/telemetry` (app/telemetry.py snapshot()).
export const studioTelemetrySchema = z.looseObject({
  // When it was read, on the Spark's clock (Unix seconds).
  time: reading,
  gpu: z.looseObject({ name: z.string().nullish(), util_pct: reading, temp_c: reading, power_w: reading }).nullish(),
  // `floor_mb`: the memory Studio's guard keeps free; it refuses work that would go below it.
  memory: z.looseObject({ total_mb: reading, available_mb: reading, floor_mb: reading, used_pct: reading }).nullish(),
  disk: z.looseObject({ free_gb: reading, total_gb: reading, used_pct: reading }).nullish(),
  jobs: z
    .looseObject({
      running: z.number(),
      queued: z.number(),
      current: z.looseObject({ title: z.string().nullish(), progress: studioJobSchema.shape.progress.catch(null) }).nullish(),
    })
    .nullish(),
  // Studio's own warnings: a full disk, low memory, a hot GPU, the workload governor.
  warnings: z.array(z.string()).catch([]),
});
export type StudioTelemetry = z.infer<typeof studioTelemetrySchema>;

// `GET /api/discover` (app/discover.py state()): every file an engine needs, found or not. On a Spark or a Mac, a need
// that is a model carries `model` (a key of app/model_catalog.json) and `model_metadata.label` (model_metadata.py).
// `state`: "expected" (the file is where Studio looks for it), "found" (elsewhere on disk, to be linked),
// "needs-conversion", "scanning" or "missing".
export const studioNeedSchema = z.looseObject({
  id: z.string(),
  label: z.string(),
  engine: z.string(),
  state: z.string(),
  model: z.string().nullish(),
  model_metadata: z.looseObject({ label: z.string() }).nullish(),
  // `shown`: the command Studio shows to install it; with `how` "first_use", a sentence saying it downloads itself.
  install: z
    .looseObject({ how: z.string().nullish().catch(null), size_gb: z.number().nullish(), shown: z.string().nullish().catch(null) })
    .nullish(),
  // Part of an engine it can run without.
  optional: z.boolean().nullish().catch(null),
  // Where it comes from, in Studio's words ("oneshot-setup-spark.sh (Comfy-Org/MOSS-Image)").
  download: z.string().nullish().catch(null),
});
export type StudioNeed = z.infer<typeof studioNeedSchema>;
// One odd need must not hide the others.
export const studioDiscoverSchema = z.looseObject({
  needs: z
    .array(z.unknown())
    .transform((items) => items.flatMap((item) => studioNeedSchema.safeParse(item).data ?? [])),
});
export type StudioDiscover = z.infer<typeof studioDiscoverSchema>;

// `GET /api/discover/install` (app/installs.py public()): the one install Studio runs at a time, `{ need: null, state:
// "idle" }` before any. `state`: "running", "done", "failed" or "gated" (a Hugging Face licence to accept, at
// `gate.page`). `lines`: the installer's last 80 lines of output; `started`, `finished`: Unix seconds.
export const studioInstallSchema = z.looseObject({
  need: z.string().nullable().catch(null),
  state: z.string(),
  label: z.string().optional().catch(undefined),
  shown: z.string().nullish().catch(null),
  lines: z.array(z.string()).catch([]),
  started: z.number().optional().catch(undefined),
  finished: z.number().optional().catch(undefined),
  size_gb: z.number().nullish().catch(null),
  reason: z.string().nullish().catch(null),
  gate: z.looseObject({ page: z.string().nullish().catch(null), repo: z.string().nullish().catch(null) }).nullish().catch(null),
});
export type StudioInstall = z.infer<typeof studioInstallSchema>;

// `GET /api/sound/state` (app/sound.py): sound effects (`sfx`) and foley, each ready or why not, with its licence.
export const studioSoundStateSchema = z.looseObject({
  kinds: z.record(z.string(), z.looseObject({ ready: z.boolean(), why: z.string(), licence: z.string().optional().catch(undefined) })),
});
export type StudioSoundState = z.infer<typeof studioSoundStateSchema>;

// `GET /api/probe?path=` (app/server.py, ffprobe): a clip's pixel size, length in seconds and whether it has a sound
// stream; null where ffprobe did not say (a song has no size). `frames` comes as a string and is not read.
const probed = <T extends z.ZodType>(schema: T) => schema.nullish().catch(null);
export const studioProbeSchema = z.looseObject({
  width: probed(z.number().int().positive()),
  height: probed(z.number().int().positive()),
  duration: probed(z.number().positive()),
  sound: probed(z.boolean()),
});
export type StudioProbe = z.infer<typeof studioProbeSchema>;
