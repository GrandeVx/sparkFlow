import { z } from 'zod';
import { assetPathSchema } from './assets';
import { idSchema } from './ids';
import { lipSyncOn, ltxLipSync } from './lipSync';
import { nodeType } from './nodes';
import { paramValue, type Choice, type NodeOptions, type ParamSpec } from './options';

type Params = Readonly<Record<string, string | number | boolean>>;

// Hard-coded: LTX-2.5's ComfyUI serves no sizes or lengths. Its sides are multiples of 32 (it rounds others down: 720
// became 704 on the Spark) and a clip is 8k + 1 frames at 24 fps. The community weights advise up to 1280 × 720 and
// 121 frames, 8 steps (4 to 16) and CFG 1 (1 to 4).
export const ltxFps = 24;
const ltxSeconds = [2, 4, 5, 8, 10, 15, 20] as const;
// Each shape's sizes, with the longest clip offered at each. Measured on the Spark on 2026-11-12: 10 s (241 frames) at
// 1280 x 704 took 236 s and lowered free memory from 65 to 59 GiB with LTX loaded; 20 s (481 frames) took 629 s and
// lowered it from 59 to 56 GiB. Every size offers up to 20 s.
const ltxSizes: Record<string, readonly (readonly [width: number, height: number, longest: (typeof ltxSeconds)[number]])[]> = {
  '16:9': [[768, 448, 20], [1024, 576, 20], [1280, 704, 20]],
  '9:16': [[448, 768, 20], [576, 1024, 20], [704, 1280, 20]],
  '1:1': [[512, 512, 20], [768, 768, 20], [960, 960, 20]],
};
// 2 s is 49 frames, 5 s 121, 10 s 241.
export const ltxFrames = (seconds: number) => seconds * ltxFps + 1;
export const ltxDefaults = { steps: 8, cfg: 1 } as const;

const spec = (options: Choice[], value?: Choice['value']): ParamSpec => ({ options, default: value ?? options.at(-1)?.value ?? null });

// The length a clip driven by `seconds` of audio gets: the fewest 8k + 1 frames (at least 9) that last as long as the
// audio, so no speech is cut, or why there is none when that is longer than `longest` frames.
export function ltxAudioFrames(seconds: number, longest: number, label: string): number | Error {
  const frames = Math.max(1, Math.ceil((seconds * ltxFps - 1) / 8)) * 8 + 1;
  const tenths = (value: number) => `${Math.round(value * 10) / 10} s`;
  return frames <= longest ? frames : new Error(`The audio is ${tenths(seconds)} long; ${label} makes clips of up to ${tenths((longest - 1) / ltxFps)}: trim it or connect a shorter one`);
}

// The params a Video node on an LTX engine offers: the engine (its picker's current value), shape, size and length;
// steps, CFG and seed as numbers. A size is the largest of its shape unless one is chosen. With an audio connected
// (`fromAudio`) the length is the audio's, and lip sync (on unless turned off) raises the CFG and adds its strength.
export function ltxOptions(engine: { id: string; label: string }, chosen: Params, fromAudio = false): NodeOptions {
  const aspect = spec(Object.keys(ltxSizes).map((value) => ({ value, label: value })), '16:9');
  const sizes = ltxSizes[String(paramValue(chosen, 'aspect', aspect))] ?? [];
  const size = spec(sizes.map(([width, height]) => ({ value: `${width}x${height}`, label: `${width} × ${height}` })));
  const longest = sizes.find(([width, height]) => `${width}x${height}` === paramValue(chosen, 'size', size))?.[2] ?? 5;
  const seconds = ltxSeconds.filter((one) => one <= longest);
  const lipSync = lipSyncOn(chosen, fromAudio);
  return {
    params: {
      quality: { options: [{ value: engine.id, label: engine.label }], default: engine.id },
      aspect,
      size,
      frames: fromAudio
        ? spec([{ value: 'audio', label: 'From the audio' }])
        : spec(seconds.map((one) => ({ value: ltxFrames(one), label: `${one}s`, note: `${ltxFrames(one)} frames` })), ltxFrames(5)),
    },
    ranges: {
      steps: { min: 4, max: 16, default: ltxDefaults.steps, integer: true },
      cfg: { min: 1, max: 4, default: lipSync ? ltxLipSync.cfg : ltxDefaults.cfg, integer: false },
      ...(lipSync ? { modality: { min: 1, max: 10, default: ltxLipSync.modality, integer: false } } : {}),
      seed: { min: 0, max: Number.MAX_SAFE_INTEGER, default: null, integer: true },
    },
    limits: {},
    chars: {},
  };
}

// The Video node's inputs an LTX engine cannot use yet: references (it takes a first frame, a last frame and one audio).
const unusable = new Set(['refs', 'refVideos']);
const listed = (words: readonly string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);

// Why a Video node on `label` cannot run with the `ports` it has connected and its looks, in plain words; none when it can.
export function ltxProblems(label: string, ports: readonly string[], looks: number): string[] {
  const named = nodeType('video').inputs.filter((port) => unusable.has(port.id) && ports.includes(port.id)).map((port) => port.label.toLowerCase());
  return [
    ...(named.length > 0
      ? [
          `${label} cannot use ${listed(named)}${ports.includes('refs') ? ' (characters, places or pictures as references)' : ''}: ` +
            `connect a picture to First frame to start the clip on it, or choose a Studio engine (MiniMax H3) to use references`,
        ]
      : []),
    ...(ports.filter((port) => port === 'refAudios').length > 1 ? [`${label} takes one audio: disconnect the others`] : []),
    ...(looks > 0 ? [`${label} cannot use looks yet: remove them or choose a Studio engine`] : []),
  ];
}

const side = z.number().int().positive().multipleOf(32);
// The request of an LTX run, as recorded on the node: what the workflow is built from. `first`, `last` and `audio` are
// the inputs' asset paths (Studio's or our own); with `audio`, `frames` is its length.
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
  first: assetPathSchema.optional(),
  last: assetPathSchema.optional(),
  audio: assetPathSchema.optional(),
  // Lip sync (an audio connected): the modality guidance's scale, and the seconds of leading silence cut from the
  // audio before it is sent (the original is put back under the clip shifted the same way).
  modality: z.number().min(1).max(10).optional(),
  audioStart: z.number().min(0).max(60).optional(),
});
export type LtxParams = z.infer<typeof ltxParamsSchema>;

type Link = [string, number];
export type ComfyWorkflow = Record<string, { class_type: string; inputs: Record<string, string | number | boolean | Link> }>;
// ffmpeg's arguments (argv, no shell) to give the clip at `files.video` the original audio at `files.audio` in place of
// the one LTX made from it, into `files.output`: the picture copied, the audio in AAC at 48 kHz from `start` s (the
// silence lip sync cut before the run), padded with silence or cut to the clip's `duration`. Each input is read as a
// local file only.
export function ltxSoundArgs(files: { video: string; audio: string; output: string }, duration: number, start = 0): string[] {
  const length = String(Number(duration.toFixed(3)));
  const input = (file: string) => ['-protocol_whitelist', 'file', '-i', file];
  return [
    'ffmpeg', '-hide_banner', '-nostdin', '-v', 'error', '-y',
    ...input(files.video),
    ...(start > 0 ? ['-ss', String(start)] : []),
    ...input(files.audio),
    '-map', '0:v:0', '-map', '1:a:0',
    '-af', `aformat=sample_rates=48000:channel_layouts=stereo,apad,atrim=end=${length}`,
    '-c:v', 'copy', '-c:a', 'aac', '-b:a', '256k', '-ar', '48000',
    '-t', length, '-movflags', '+faststart',
    files.output,
  ];
}

// The node of ltxWorkflow whose output is the clip.
export const ltxOutputNode = '10';

// The files LTXV25ModelsLoader loads, by their names in ComfyUI's model folders: the DiT (a safetensors or a GGUF), the
// Gemma text encoder with its projection, and the two VAEs. Which ones come from the engine's active package.
export type LtxModels = { unet_name: string; clip_name: string; video_vae_name: string; audio_vae_name: string };
// The uncensored v1.1 build installed by hand on the Spark, found through ComfyUI's own extra_model_paths.yaml.
export const ltxUncensoredModels: LtxModels = {
  unet_name: 'ltx25_uncensored_v1.1-fp8_scaled.safetensors',
  clip_name: 'gemma4_12b_ltx25_uncensored-int8.safetensors',
  video_vae_name: 'ltx25_uncensored_video_vae.safetensors',
  audio_vae_name: 'ltx25_uncensored_audio_vae.safetensors',
};
const sampler = (params: LtxParams, model: Link, positive: Link, negative: Link, latent: Link): ComfyWorkflow[string] => ({
  class_type: 'KSampler',
  inputs: { model, positive, negative, latent_image: latent, seed: params.seed, steps: params.steps, cfg: params.cfg, sampler_name: 'euler', scheduler: 'simple', denoise: 1 },
});
// Lip sync's model: core LTXVModalityGuidance (comfy_extras/nodes_lt.py) runs one more pass per step with the
// audio-video cross-attention cut and pushes the result toward the coupled one, (scale - 1) x the difference. It is
// a post-CFG hook on the model, so the KSampler stays; Lightricks' dual video/audio CFG is left out: the audio is held
// (mask 0), so its CFG cannot change it, and unequal scales cost an unconditioned pass even at video CFG 1.
const guided = (params: LtxParams): ComfyWorkflow =>
  params.modality === undefined
    ? {}
    : { '19': { class_type: 'LTXVModalityGuidance', inputs: { model: ['14', 0], modality_scale: params.modality, start_percent: 0, end_percent: 1 } } };
const modelOf = (params: LtxParams): Link => (params.modality === undefined ? ['14', 0] : ['19', 0]);
const decoded = (latent: Link, prefix: string): ComfyWorkflow => ({
  '9': {
    class_type: 'LTXV25AVDecode',
    inputs: { latent, vae: ['1', 2], audio_vae: ['1', 3], fps: ltxFps, tile_size: 512, overlap: 64, temporal_size: 64, temporal_overlap: 16 },
  },
  [ltxOutputNode]: { class_type: 'SaveVideo', inputs: { video: ['9', 0], filename_prefix: prefix, format: 'auto', codec: 'auto' } },
});

// LTX-2.5's text-to-video-with-sound graph in ComfyUI's API format, as the community workflow on the Spark has it
// (/opt/ai/ltx25-lab/LTX25-community-api.json), with the run's prompt, size, length, steps, CFG and seed. The clip is
// saved under `prefix` in ComfyUI's output folder; `models` are the loader's files.
//
// With inputs, `names` gives the file each input's path has in ComfyUI's input folder, and the prompt, size and
// latent come from the pack's LTXV25VidToVideo (custom_nodes/ComfyUI-GGUF-Loader/nodes/ltx25.py), its one node that
// holds both a first frame (`images`, core LTXVImgToVideoInplace's math) and an audio (`reference_audio`, encoded
// and held with mask 0, so the clip is made to it and keeps it). It builds its latent at half the size it is given,
// for its two-pass recipe whose x2 latent upscaler is not installed: it is given twice ours, and the one pass is
// ours. The first frame is held fully (1.0, as the community i2v workflow ltx25_i2v_simple.json does in one pass),
// after the pack's H.264 round-trip (img_compression 18). A last frame is core LTXVAddGuide's keyframe at the end of
// the video half (it takes no AV latent), cut off again by the pack's LTXV25CropVideoGuide before the decode.
export function ltxWorkflow(params: LtxParams, prefix: string, names: Readonly<Record<string, string>> = {}, models: LtxModels = ltxUncensoredModels): ComfyWorkflow {
  const { prompt, negative, width, height, frames, first, last, audio } = params;
  const loader: ComfyWorkflow[string] = { class_type: 'LTXV25ModelsLoader', inputs: { ...models } };
  if (first === undefined && last === undefined && audio === undefined) {
    return {
      '1': loader,
      '2': { class_type: 'CLIPTextEncode', inputs: { clip: ['1', 1], text: prompt } },
      '3': { class_type: 'CLIPTextEncode', inputs: { clip: ['1', 1], text: negative } },
      '4': { class_type: 'LTXVConditioning', inputs: { positive: ['2', 0], negative: ['3', 0], frame_rate: ltxFps } },
      '5': { class_type: 'EmptyLTXVLatentVideo', inputs: { width, height, length: frames, batch_size: 1 } },
      '6': { class_type: 'LTXVEmptyLatentAudio', inputs: { audio_vae: ['1', 3], frames_number: frames, frame_rate: ltxFps, batch_size: 1 } },
      '7': { class_type: 'LTXVConcatAVLatent', inputs: { video_latent: ['5', 0], audio_latent: ['6', 0] } },
      '8': sampler(params, ['1', 0], ['4', 0], ['4', 1], ['7', 0]),
      ...decoded(['8', 0], prefix),
    };
  }
  const name = (path: string) => {
    const found = names[path];
    if (found === undefined) throw new Error(`${path} was not sent to LTX-2.5`);
    return found;
  };
  const prep: ComfyWorkflow = {
    '1': loader,
    ...(first === undefined ? {} : { '11': { class_type: 'LoadImage', inputs: { image: name(first) } } }),
    ...(audio === undefined ? {} : { '13': { class_type: 'LoadAudio', inputs: { audio: name(audio) } } }),
    '14': {
      class_type: 'LTXV25VidToVideo',
      inputs: {
        model: ['1', 0],
        clip: ['1', 1],
        vae: ['1', 2],
        audio_vae: ['1', 3],
        mode: first === undefined ? 't2v' : 'i2v',
        prompt,
        negative_prompt: negative,
        width: width * 2,
        height: height * 2,
        length: frames,
        frame_rate: ltxFps,
        batch_size: 1,
        ...(first === undefined ? {} : { images: ['11', 0] as Link, image_strength: 1, img_compression: 18 }),
        ...(audio === undefined ? {} : { reference_audio: ['13', 0] as Link, length_from_audio: false }),
      },
    },
    ...guided(params),
  };
  if (last === undefined) return { ...prep, '8': sampler(params, modelOf(params), ['14', 1], ['14', 2], ['14', 3]), ...decoded(['8', 0], prefix) };
  return {
    ...prep,
    '12': { class_type: 'LoadImage', inputs: { image: name(last) } },
    '15': { class_type: 'LTXVSeparateAVLatent', inputs: { av_latent: ['14', 3] } },
    '16': {
      class_type: 'LTXVAddGuide',
      inputs: { positive: ['14', 1], negative: ['14', 2], vae: ['1', 2], latent: ['15', 0], image: ['12', 0], frame_idx: -1, strength: 1 },
    },
    '17': { class_type: 'LTXVConcatAVLatent', inputs: { video_latent: ['16', 2], audio_latent: ['15', 1] } },
    '8': sampler(params, modelOf(params), ['16', 0], ['16', 1], ['17', 0]),
    '18': { class_type: 'LTXV25CropVideoGuide', inputs: { positive: ['16', 0], negative: ['16', 1], latent: ['8', 0] } },
    ...decoded(['18', 2], prefix),
  };
}
