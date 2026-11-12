import { z } from 'zod';
import { idSchema } from './ids';
import { nodeType } from './nodes';
import { paramValue, type Choice, type NodeOptions, type ParamSpec } from './options';

type Params = Readonly<Record<string, string | number | boolean>>;

// Hard-coded: LTX-2.5's ComfyUI serves no sizes or lengths. Its sides are multiples of 32 (it rounds others down: 720
// became 704 on the Spark) and a clip is 8k + 1 frames at 24 fps. The community weights advise up to 1280 × 720 and
// 121 frames, 8 steps (4 to 16) and CFG 1 (1 to 4).
export const ltxFps = 24;
const ltxSeconds = [2, 4, 5, 8, 10] as const;
// Each shape's sizes, with the longest clip offered at each. Clips over 5 s are not measured yet at the largest sizes
// (about 0.9 MP, the nearest to 1 MP offered): memory grows with size times length, and running out can take the
// Spark down. Those stop at 5 s (121 frames) until longer ones are measured; 8 s and 10 s stay for smaller sizes.
const ltxSizes: Record<string, readonly (readonly [width: number, height: number, longest: (typeof ltxSeconds)[number]])[]> = {
  '16:9': [[768, 448, 10], [1024, 576, 10], [1280, 704, 5]],
  '9:16': [[448, 768, 10], [576, 1024, 10], [704, 1280, 5]],
  '1:1': [[512, 512, 10], [768, 768, 10], [960, 960, 5]],
};
// 2 s is 49 frames, 5 s 121, 10 s 241.
export const ltxFrames = (seconds: number) => seconds * ltxFps + 1;
export const ltxDefaults = { steps: 8, cfg: 1 } as const;

const spec = (options: Choice[], value?: Choice['value']): ParamSpec => ({ options, default: value ?? options.at(-1)?.value ?? null });

// The params a Video node on an LTX engine offers: the engine (its picker's current value), shape, size and length;
// steps, CFG and seed as numbers. A size is the largest of its shape unless one is chosen.
export function ltxOptions(engine: { id: string; label: string }, chosen: Params): NodeOptions {
  const aspect = spec(Object.keys(ltxSizes).map((value) => ({ value, label: value })), '16:9');
  const sizes = ltxSizes[String(paramValue(chosen, 'aspect', aspect))] ?? [];
  const size = spec(sizes.map(([width, height]) => ({ value: `${width}x${height}`, label: `${width} × ${height}` })));
  const longest = sizes.find(([width, height]) => `${width}x${height}` === paramValue(chosen, 'size', size))?.[2] ?? 5;
  const seconds = ltxSeconds.filter((one) => one <= longest);
  return {
    params: {
      quality: { options: [{ value: engine.id, label: engine.label }], default: engine.id },
      aspect,
      size,
      frames: spec(seconds.map((one) => ({ value: ltxFrames(one), label: `${one}s`, note: `${ltxFrames(one)} frames` })), ltxFrames(5)),
    },
    ranges: {
      steps: { min: 4, max: 16, default: ltxDefaults.steps, integer: true },
      cfg: { min: 1, max: 4, default: ltxDefaults.cfg, integer: false },
      seed: { min: 0, max: Number.MAX_SAFE_INTEGER, default: null, integer: true },
    },
    limits: {},
    chars: {},
  };
}

// The Video node's inputs an LTX engine cannot use yet: everything but the prompt.
const unusable = new Set(['first', 'last', 'refs', 'refVideos', 'refAudios']);
const listed = (words: readonly string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);

// Why a Video node on `label` cannot run with the `ports` it has connected and its looks, in plain words; none when it can.
export function ltxProblems(label: string, ports: readonly string[], looks: number): string[] {
  const named = nodeType('video').inputs.filter((port) => unusable.has(port.id) && ports.includes(port.id)).map((port) => port.label.toLowerCase());
  return [
    ...(named.length > 0 ? [`${label} cannot use the ${listed(named)} yet: disconnect ${named.length === 1 ? 'it' : 'them'} or choose a Studio engine`] : []),
    ...(looks > 0 ? [`${label} cannot use looks yet: remove them or choose a Studio engine`] : []),
  ];
}

const side = z.number().int().positive().multipleOf(32);
// The request of an LTX run, as recorded on the node: what the workflow is built from.
export const ltxParamsSchema = z.object({
  engine: idSchema,
  prompt: z.string().min(1),
  negative: z.string(),
  width: side,
  height: side,
  frames: z.number().int().min(9).refine((frames) => frames % 8 === 1, 'a clip is 8k + 1 frames'),
  steps: z.number().int().min(1).max(100),
  cfg: z.number().min(0).max(30),
  seed: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
});
export type LtxParams = z.infer<typeof ltxParamsSchema>;

type Link = [string, number];
export type ComfyWorkflow = Record<string, { class_type: string; inputs: Record<string, string | number | Link> }>;
// The node of ltxWorkflow whose output is the clip.
export const ltxOutputNode = '10';

// LTX-2.5's text-to-video-with-sound graph in ComfyUI's API format, as the community workflow on the Spark has it
// (/opt/ai/ltx25-lab/LTX25-community-api.json), with the run's prompt, size, length, steps, CFG and seed. The clip is
// saved under `prefix` in ComfyUI's output folder.
export function ltxWorkflow(params: LtxParams, prefix: string): ComfyWorkflow {
  const { prompt, negative, width, height, frames, steps, cfg, seed } = params;
  return {
    '1': {
      class_type: 'LTXV25ModelsLoader',
      inputs: {
        unet_name: 'ltx25_uncensored_v1.1-fp8_scaled.safetensors',
        clip_name: 'gemma4_12b_ltx25_uncensored-int8.safetensors',
        video_vae_name: 'ltx25_uncensored_video_vae.safetensors',
        audio_vae_name: 'ltx25_uncensored_audio_vae.safetensors',
      },
    },
    '2': { class_type: 'CLIPTextEncode', inputs: { clip: ['1', 1], text: prompt } },
    '3': { class_type: 'CLIPTextEncode', inputs: { clip: ['1', 1], text: negative } },
    '4': { class_type: 'LTXVConditioning', inputs: { positive: ['2', 0], negative: ['3', 0], frame_rate: ltxFps } },
    '5': { class_type: 'EmptyLTXVLatentVideo', inputs: { width, height, length: frames, batch_size: 1 } },
    '6': { class_type: 'LTXVEmptyLatentAudio', inputs: { audio_vae: ['1', 3], frames_number: frames, frame_rate: ltxFps, batch_size: 1 } },
    '7': { class_type: 'LTXVConcatAVLatent', inputs: { video_latent: ['5', 0], audio_latent: ['6', 0] } },
    '8': {
      class_type: 'KSampler',
      inputs: {
        model: ['1', 0],
        positive: ['4', 0],
        negative: ['4', 1],
        latent_image: ['7', 0],
        seed,
        steps,
        cfg,
        sampler_name: 'euler',
        scheduler: 'simple',
        denoise: 1,
      },
    },
    '9': {
      class_type: 'LTXV25AVDecode',
      inputs: { latent: ['8', 0], vae: ['1', 2], audio_vae: ['1', 3], fps: ltxFps, tile_size: 512, overlap: 64, temporal_size: 64, temporal_overlap: 16 },
    },
    [ltxOutputNode]: { class_type: 'SaveVideo', inputs: { video: ['9', 0], filename_prefix: prefix, format: 'auto', codec: 'auto' } },
  };
}
