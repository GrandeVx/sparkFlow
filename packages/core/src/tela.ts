import { z } from 'zod';
import { assetPathSchema } from './assets';
import { pathsOf, promptOf, type Built } from './adapters/shared';
import type { FlowNode } from './flow';
import { idSchema } from './ids';
import type { ResolvedInputs } from './inputs';
import type { NodeOptions } from './options';
import type { StudioRequest } from './studio';

// Native C++/CUDA MiniMax-H3 inference engine (sfumato-ai/tela): runs both H3 Video (FL2VA / Ref2VA) and H3 Image
// directly without ComfyUI, with quantized checkpoints (INT4 W4A8, INT8, BF16) and x0 latent Draft -> Refine.
export const TELA_VIDEO_ENGINE = 'tela-h3';
export const TELA_IMAGE_ENGINE = 'tela-h3-image';

export const telaQuantModes = ['w4a8', 'int8', 'bf16'] as const;
export type TelaQuant = (typeof telaQuantModes)[number];

export const telaVideoModes = ['draft', 'full'] as const;
export type TelaVideoMode = (typeof telaVideoModes)[number];

export const telaRefinePresets = {
  balanced: { label: 'Balanced (t* = 0.2 · +5 steps)', resumeT: 0.2, totalSteps: 25 },
  detail: { label: 'Max detail (t* = 0.4 · +10 steps)', resumeT: 0.4, totalSteps: 25 },
} as const;
export type TelaRefinePreset = keyof typeof telaRefinePresets;

export type TelaSize = { id: string; label: string; width: number; height: number };

export const telaVideoSizes: readonly TelaSize[] = [
  { id: '1280x768', label: '16:9 HD (1280 × 768)', width: 1280, height: 768 },
  { id: '768x1280', label: '9:16 Vertical (768 × 1280)', width: 768, height: 1280 },
  { id: '960x544', label: '16:9 Fast (960 × 544)', width: 960, height: 544 },
  { id: '544x960', label: '9:16 Fast (544 × 960)', width: 544, height: 960 },
];

export const telaImageSizes: readonly TelaSize[] = [
  { id: '1344x768', label: '16:9 (1344 × 768)', width: 1344, height: 768 },
  { id: '1024x1024', label: '1:1 (1024 × 1024)', width: 1024, height: 1024 },
  { id: '768x1344', label: '9:16 (768 × 1344)', width: 768, height: 1344 },
  { id: '2048x1152', label: '16:9 2K (2048 × 1152)', width: 2048, height: 1152 },
];

// 24 fps H3 frame counts (4k + 1 or 124 for standard 5 s).
export const telaDurations: readonly { seconds: number; frames: number; label: string }[] = [
  { seconds: 3, frames: 73, label: '3 s' },
  { seconds: 5, frames: 124, label: '5 s' },
];

export const telaDefaultVideoSize = telaVideoSizes[0]!;
export const telaDefaultImageSize = telaImageSizes[0]!;
export const telaDefaultFrames = 124;
export const telaDraftSteps = 8;
export const telaFullSteps = 25;

export function isTelaVideoNode(params: Readonly<Record<string, unknown>>): boolean {
  return params['quality'] === TELA_VIDEO_ENGINE;
}

export function isTelaImageNode(params: Readonly<Record<string, unknown>>): boolean {
  return params['image_model'] === TELA_IMAGE_ENGINE;
}

// Shifted flow-matching sigma schedule (matches ModelSamplingAV / tela's --shift 6/3):
// sigma(u) = (s * u) / (1 + (s - 1) * u) for u linearly spaced from 1 down to 0.
export function telaKnots(steps: number, shiftVideo = 6): string {
  const n = Math.max(1, Math.round(steps));
  const out: string[] = [];
  for (let i = 0; i <= n; i++) {
    const u = 1 - i / n;
    const sigma = i === n ? 0 : (shiftVideo * u) / (1 + (shiftVideo - 1) * u);
    out.push(sigma === 0 ? '0' : Number(sigma.toFixed(6)).toString());
  }
  return out.join(',');
}

export const telaCheckpointSchema = z.object({
  file: z.string().min(1),
  path: z.string().min(1),
  sizeBytes: z.number().int().min(0),
  quant: z.enum(telaQuantModes),
  kind: z.enum(['fl2va', 'ref2va', 'image', 'other']),
});
export type TelaCheckpoint = z.infer<typeof telaCheckpointSchema>;

export const telaLatentUsageSchema = z.object({
  usedBytes: z.number().int().min(0),
  capBytes: z.number().int().min(0),
  freeDiskBytes: z.number().int().min(0),
  sessions: z.number().int().min(0),
});
export type TelaLatentUsage = z.infer<typeof telaLatentUsageSchema>;

// `GET /app-api/tela/status`: whether the native Tela binary and models are present on this host.
export const telaStatusSchema = z.object({
  available: z.boolean(),
  binary: z.string().nullable(),
  modelsDir: z.string().nullable(),
  checkpoints: z.array(telaCheckpointSchema),
  codecs: z.object({
    text: z.boolean(),
    videoVae: z.boolean(),
    audioVae: z.boolean(),
  }),
  latentCache: telaLatentUsageSchema,
  why: z.string().optional(),
});
export type TelaStatus = z.infer<typeof telaStatusSchema>;

export const telaRefineSchema = z.object({
  draftId: idSchema,
  resumeT: z.number().gt(0).lte(1),
  targetQuant: z.enum(telaQuantModes),
  totalSteps: z.number().int().min(4).max(50).default(telaFullSteps),
  promptOverride: z.string().max(4000).optional(),
  keepDraft: z.boolean().optional(),
});
export type TelaRefineBody = z.infer<typeof telaRefineSchema>;

export const telaParamsSchema = z.object({
  mode: z.enum(['video', 'image']),
  prompt: z.string(),
  negative: z.string().optional(),
  width: z.number().int().min(256).max(4096),
  height: z.number().int().min(256).max(4096),
  frames: z.number().int().min(1).max(241),
  steps: z.number().int().min(1).max(50),
  seed: z.number().int().min(0),
  quant: z.enum(telaQuantModes),
  shiftVideo: z.number().min(1).max(20).default(6),
  shiftAudio: z.number().min(1).max(20).default(3),
  audio: z.enum(['generate', 'none']).default('generate'),
  spark: z.boolean().default(true),
  protectAudioW4a8: z.boolean().default(false),
  draft: z.boolean().default(false),
  draftId: idSchema.optional(),
  refine: z
    .object({
      draftId: idSchema,
      resumeT: z.number().gt(0).lte(1),
      targetQuant: z.enum(telaQuantModes),
    })
    .optional(),
  firstImage: assetPathSchema.optional(),
  refs: z.array(assetPathSchema).optional(),
});
export type TelaParams = z.infer<typeof telaParamsSchema>;

export function telaVideoOptions(params: Readonly<Record<string, unknown>>): NodeOptions {
  const isDraft = params['tela_mode'] !== 'full';
  return {
    params: {
      quality: {
        options: [{ value: TELA_VIDEO_ENGINE, label: 'H3 Tela (Native)' }],
        default: TELA_VIDEO_ENGINE,
      },
      tela_mode: {
        options: [
          { value: 'draft', label: 'Draft & Refine', note: 'Fast 8-step preview + latent x0 refine' },
          { value: 'full', label: 'Direct Render', note: 'Single-pass 25-step production render' },
        ],
        default: 'draft',
      },
      tela_quant: {
        options: [
          { value: 'w4a8', label: 'INT4 W4A8', note: '~11 GB weights · fastest & lowest RAM' },
          { value: 'int8', label: 'INT8', note: '~21 GB weights · near-lossless' },
          { value: 'bf16', label: 'BF16', note: '~42 GB weights · reference quality' },
        ],
        default: 'w4a8',
      },
      preset: {
        options: telaVideoSizes.map((s) => ({ value: s.id, label: s.label })),
        default: telaDefaultVideoSize.id,
      },
      seconds: {
        options: telaDurations.map((d) => ({ value: d.seconds, label: d.label })),
        default: 5,
      },
      tela_audio: {
        options: [
          { value: 'generate', label: 'Audio on' },
          { value: 'none', label: 'Silent' },
        ],
        default: 'generate',
      },
    },
    ranges: {
      steps: { min: 4, max: 35, default: isDraft ? telaDraftSteps : telaFullSteps, integer: true },
      seed: { min: 0, max: 2147483647, default: null, integer: true },
    },
    limits: { first: 1, refs: 4 },
    chars: { prompt: 4000 },
  };
}

export function telaImageOptions(): NodeOptions {
  return {
    params: {
      image_model: {
        options: [{ value: TELA_IMAGE_ENGINE, label: 'H3 Image (Tela INT4)' }],
        default: TELA_IMAGE_ENGINE,
      },
      tela_quant: {
        options: [
          { value: 'w4a8', label: 'INT4 W4A8', note: '~11 GB weights · fast' },
          { value: 'int8', label: 'INT8', note: 'Higher precision' },
          { value: 'bf16', label: 'BF16', note: 'Reference quality' },
        ],
        default: 'w4a8',
      },
      size: {
        options: telaImageSizes.map((s) => ({ value: s.id, label: s.label })),
        default: telaDefaultImageSize.id,
      },
    },
    ranges: {
      steps: { min: 4, max: 40, default: 16, integer: true },
      seed: { min: 0, max: 2147483647, default: null, integer: true },
    },
    limits: { images: 4 },
    chars: { prompt: 4000 },
  };
}

function pickSize(raw: unknown, table: readonly TelaSize[], fallback: TelaSize): TelaSize {
  if (typeof raw === 'string') {
    const found = table.find((s) => s.id === raw);
    if (found) return found;
  }
  return fallback;
}

function pickQuant(raw: unknown): TelaQuant {
  return raw === 'int8' || raw === 'bf16' || raw === 'w4a8' ? raw : 'w4a8';
}

function intOr(raw: unknown, fallback: number, min: number, max: number): number {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function buildTelaVideoRequest(node: FlowNode, inputs: ResolvedInputs, draftId?: string): Built {
  const prompt = promptOf(node, inputs);
  if (prompt === '') return { ok: false, errors: ['Prompt is required'] };
  const size = pickSize(node.params['preset'], telaVideoSizes, telaDefaultVideoSize);
  const seconds = intOr(node.params['seconds'], 5, 1, 10);
  const frames = telaDurations.find((d) => d.seconds === seconds)?.frames ?? telaDefaultFrames;
  const draft = node.params['tela_mode'] !== 'full';
  const steps = intOr(node.params['steps'], draft ? telaDraftSteps : telaFullSteps, 4, 35);
  const quant = pickQuant(node.params['tela_quant']);
  const seed = intOr(node.params['seed'], 0, 0, 2147483647);
  const audio = node.params['tela_audio'] === 'none' ? 'none' : 'generate';
  const negative = typeof node.params['negative'] === 'string' && node.params['negative'].trim() !== '' ? node.params['negative'].trim() : undefined;
  const firstImage = pathsOf(inputs, 'first')[0];
  const refs = pathsOf(inputs, 'refs');
  const params: Record<string, z.util.JSONType> = {
    mode: 'video',
    prompt,
    ...(negative === undefined ? {} : { negative }),
    width: size.width,
    height: size.height,
    frames,
    steps,
    seed,
    quant,
    shiftVideo: 6,
    shiftAudio: 3,
    audio,
    spark: node.params['tela_spark'] !== false,
    protectAudioW4a8: node.params['tela_protect_audio'] === true,
    draft,
    ...(draft && draftId !== undefined ? { draftId } : {}),
    ...(firstImage === undefined ? {} : { firstImage }),
    ...(refs.length > 0 ? { refs } : {}),
  };
  const request: StudioRequest = { kind: 'video', target: 'tela', params };
  return { ok: true, request };
}

export function buildTelaImageRequest(node: FlowNode, inputs: ResolvedInputs): Built {
  const prompt = promptOf(node, inputs);
  if (prompt === '') return { ok: false, errors: ['Prompt is required'] };
  const size = pickSize(node.params['size'], telaImageSizes, telaDefaultImageSize);
  const steps = intOr(node.params['steps'], 16, 4, 40);
  const quant = pickQuant(node.params['tela_quant']);
  const seed = intOr(node.params['seed'], 0, 0, 2147483647);
  const negative = typeof node.params['negative'] === 'string' && node.params['negative'].trim() !== '' ? node.params['negative'].trim() : undefined;
  const refs = pathsOf(inputs, 'images');
  const params: Record<string, z.util.JSONType> = {
    mode: 'image',
    prompt,
    ...(negative === undefined ? {} : { negative }),
    width: size.width,
    height: size.height,
    frames: 1,
    steps,
    seed,
    quant,
    shiftVideo: 6,
    shiftAudio: 3,
    audio: 'none',
    spark: false,
    protectAudioW4a8: false,
    draft: false,
    ...(refs.length > 0 ? { refs } : {}),
  };
  const request: StudioRequest = { kind: 'image', target: 'tela', params };
  return { ok: true, request };
}

export function buildTelaRefineRequest(
  draft: {
    id: string;
    prompt: string;
    seed: number;
    width: number;
    height: number;
    frames: number;
    shiftVideo: number;
    shiftAudio: number;
    audio: 'generate' | 'none';
  },
  body: TelaRefineBody,
): StudioRequest {
  const params: Record<string, z.util.JSONType> = {
    mode: 'video',
    prompt: body.promptOverride?.trim() || draft.prompt,
    width: draft.width,
    height: draft.height,
    frames: draft.frames,
    steps: body.totalSteps,
    seed: draft.seed,
    quant: body.targetQuant,
    shiftVideo: draft.shiftVideo,
    shiftAudio: draft.shiftAudio,
    audio: draft.audio,
    spark: true,
    protectAudioW4a8: false,
    draft: false,
    refine: {
      draftId: draft.id,
      resumeT: body.resumeT,
      targetQuant: body.targetQuant,
    },
  };
  return { kind: 'video', target: 'tela', params };
}
