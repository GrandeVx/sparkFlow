import type { ModelGroupId } from './catalogue';
import type { ltxVariants, telaVariants } from './packages';
import type { Capabilities } from './studio';

// The Models page's cards: what each model does, in our words. Hand-written: Studio and the LTX packages say whether
// a model is installed and how large it is, but not who made it, what it can make or what it looks like. Written on
// 2026-11-12 from each model's official page (Hugging Face, GitHub); check them again when a model is added or
// upgraded. Chips Studio can tell are derived in `modelChips` instead.

export type Capability = 't2v' | 'i2v' | 'a2v' | 'refs' | 't2i' | 'edit' | 'speech' | 'clone' | 'music' | 'lyrics' | 't2s' | 'v2s' | 'upscale' | 'chat' | 'vision';

// Every capability chip, in the order a card shows them.
export const capabilityLabels: Record<Capability, string> = {
  t2v: 'Text → Video',
  i2v: 'Image → Video',
  a2v: 'Audio → Video',
  refs: 'References',
  t2i: 'Text → Image',
  edit: 'Image edit',
  speech: 'Speech',
  clone: 'Voice clone',
  music: 'Music',
  lyrics: 'Lyrics → Song',
  t2s: 'Text → Sound',
  v2s: 'Video → Sound',
  upscale: 'Upscale',
  chat: 'Chat',
  vision: 'Vision',
};

// A card's image, from `apps/web/public/models/` (SOURCES.md there names each one's source). `cover`: a picture that
// fills the header; `mark`: a square logo, shown as a tile; `wordmark`: a wide logo on transparency.
export type ModelImage = { src: string; fit: 'cover' | 'mark' | 'wordmark' };
export type ModelFacts = {
  publisher: string;
  description: string;
  image?: ModelImage;
  can: readonly Capability[];
  // What it reaches: steps, size, length, "With sound".
  quality?: readonly string[];
  // Made for adult content: an "18+" chip, and the card says so.
  adult?: boolean;
  // The run statistics' engine ids for it, when they are not the card's own id.
  stats?: readonly string[];
};

const image = (name: string, fit: ModelImage['fit']): ModelImage => ({ src: `/models/${name}.webp`, fit });
const h3 = image('minimax-h3', 'cover');
const ltx = image('ltx', 'mark');
// LTX-2.5's limits as our engine runs it (ltx.ts).
const ltxCan: Capability[] = ['t2v', 'i2v', 'a2v'];
const ltxQuality = ['With sound', 'Up to 20 s', 'Up to 1280 × 704'];

// The LTX-2.5 and Tela H3 builds the package routes install (packages.ts), by variant.
export type LtxVariant = (typeof ltxVariants)[number];
export type TelaVariant = (typeof telaVariants)[number];

// By `<group>/<id>`: the Models page group and the model's id there (`ltx/<variant>` for the LTX builds).
export const modelFacts: Readonly<Record<string, ModelFacts>> = {
  'video/video': {
    publisher: 'FastVideo · MiniMax',
    description: 'MiniMax H3 in a few passes: clips with sound from a prompt or a first frame.',
    image: h3,
    can: ['t2v', 'i2v'],
    quality: ['With sound'],
    stats: ['fh4', 'fh8', 'fh20', 'h3'],
  },
  'video/ref2va': {
    publisher: 'MiniMax',
    description: 'Video with stereo sound, steered by reference pictures, clips and audio.',
    image: h3,
    can: ['refs', 't2v'],
    quality: ['With sound'],
  },
  'tela/codecs': {
    publisher: 'MiniMax · Qwen',
    description: 'Shared H3 codecs required once for all Tela video & image models: Qwen3-VL INT8 text encoder, Video VAE INT8, and Audio VAE FP32.',
    image: h3,
    can: ['t2v', 't2i'],
    quality: ['Required once', '~30 GB'],
  },
  'tela/fl2va-int4': {
    publisher: 'Sfumato · MiniMax',
    description: 'Native C++/CUDA H3 FL2VA quantized to INT4 (W4A8): 11 GB weights, 42 GB peak RAM, 8-step Draft + x0 Latent Refine.',
    image: h3,
    can: ['t2v', 'i2v'],
    quality: ['INT4 W4A8', 'With sound', 'Draft → Refine'],
  },
  'tela/fl2va-int8': {
    publisher: 'MiniMax',
    description: 'Native C++/CUDA H3 FL2VA in INT8 ConvRot: ~21 GB weights, near-lossless quality for production refine.',
    image: h3,
    can: ['t2v', 'i2v'],
    quality: ['INT8', 'With sound', 'Production'],
  },
  'tela/fl2va-bf16': {
    publisher: 'MiniMax',
    description: 'Native C++/CUDA H3 FL2VA in full BF16: ~40 GB weights, reference-grade quality for final production refine.',
    image: h3,
    can: ['t2v', 'i2v'],
    quality: ['BF16', 'With sound', 'Reference'],
  },
  'tela/ref2va-int4': {
    publisher: 'Sfumato · MiniMax',
    description: 'Native C++/CUDA H3 Ref2VA quantized to INT4 (W4A8): reference-steered video with stereo sound in 11 GB.',
    image: h3,
    can: ['refs', 't2v'],
    quality: ['INT4 W4A8', 'With sound'],
  },
  'tela/image-int4': {
    publisher: 'Sfumato · MiniMax',
    description: 'Native C++/CUDA H3 Image quantized to INT4 (W4A8): high-resolution stills without ComfyUI.',
    image: image('minimax-h3-image', 'cover'),
    can: ['t2i', 'refs'],
    quality: ['INT4 W4A8', 'Up to 2K'],
  },
  'ltx/official': {
    publisher: 'Lightricks',
    description: 'Lightricks’ own weights: video with matching sound from text, a picture or audio.',
    image: ltx,
    can: ltxCan,
    quality: ltxQuality,
    stats: ['ltx25'],
  },
  'ltx/community': {
    publisher: 'Community build',
    description: 'LTX-2.5 at near-original quality, in a build anyone can download without a token.',
    image: ltx,
    can: ltxCan,
    quality: ltxQuality,
    stats: ['ltx25'],
  },
  'ltx/uncensored': {
    publisher: 'Community build',
    description: 'LTX-2.5 fine-tuned without its content filter, for adult work. Same inputs.',
    image: ltx,
    can: ltxCan,
    quality: ltxQuality,
    adult: true,
    stats: ['ltx25'],
  },
  'image/qwen': { publisher: 'Qwen · Alibaba', description: 'Fast text-to-image with clean typography, and edits of your pictures.', image: image('qwen-image', 'wordmark'), can: ['t2i'], quality: ['8 steps'] },
  'image/qwen-full': { publisher: 'Qwen · Alibaba', description: 'The full Qwen-Image 2.1 base model: slower, with more detail and range.', image: image('qwen-image', 'wordmark'), can: ['t2i'], quality: ['40 steps'] },
  'image/minimax-h3-image': {
    publisher: 'MiniMax',
    description: 'Pictures and edits, with references named <Picture n> in the prompt.',
    image: image('minimax-h3-image', 'cover'),
    can: ['t2i', 'refs'],
    quality: ['Up to 16 MP'],
  },
  'image/flux3k-fast': { publisher: 'Black Forest Labs', description: 'FLUX3-K distilled for speed: sharp pictures from a prompt in a few passes.', image: image('flux3', 'mark'), can: ['t2i'], quality: ['16 steps'] },
  'image/flux3k-full': { publisher: 'Black Forest Labs', description: 'The full FLUX3-K: the most prompt-faithful pictures of the family.', image: image('flux3', 'mark'), can: ['t2i'], quality: ['50 steps'] },
  'image/moss-image': { publisher: 'OpenMOSS', description: 'An open text-to-image model with a strong sense of composition.', image: image('moss-image', 'mark'), can: ['t2i'], quality: ['25 steps'] },
  'speech/voice': {
    publisher: 'Fish Audio',
    description: 'Expressive multi-speaker speech in stock voices, or one cloned from a short clip.',
    image: image('fish-audio', 'mark'),
    can: ['speech', 'clone'],
  },
  'music/yue2': { publisher: 'Multimodal Art Projection', description: 'Full songs, vocals and band, from your lyrics and a style.', image: image('yue2', 'mark'), can: ['music', 'lyrics'] },
  'music/music3': { publisher: 'MiniMax', description: 'Production-ready songs with vocals, from a caption and lyrics.', image: image('minimax-music3', 'cover'), can: ['music', 'lyrics'] },
  'sfx/sfx': { publisher: 'Stability AI · sound effects', description: 'Sound effects and ambiences from a description.', image: image('stable-audio', 'mark'), can: ['t2s'], quality: ['Up to 47 s'] },
  'sfx/foley': { publisher: 'MMAudio team · foley', description: 'Foley in sync with a clip: footsteps, doors, what is on screen.', can: ['v2s'] },
  'upscale/recavsr': { publisher: 'Open research model', description: 'Video super-resolution that keeps the frame rate and the sound.', can: ['upscale'], quality: ['2x', '4x'] },
  'upscale/h3': { publisher: 'MiniMax H3 LoRA', description: 'Re-renders a clip larger with H3 and the Video Upscaler LoRA.', can: ['upscale'] },
  'llm/qwen38': { publisher: 'Qwen · Alibaba', description: 'The local assistant that writes prompts and reads pictures.', image: image('qwen38', 'mark'), can: ['chat'], quality: ['FP4'] },
};

export const factsOf = (group: ModelGroupId | 'ltx' | 'tela', id: string): ModelFacts | undefined => modelFacts[`${group}/${id}`];

const sizeText = ([width, height]: readonly [number, number]) => `Up to ${width} × ${height}`;
const lengthText = (seconds: number) => (seconds >= 60 && seconds % 60 === 0 ? `Up to ${seconds / 60} min` : `Up to ${seconds} s`);

// What Studio tells of a model that a card shows as a chip.
function derived(group: ModelGroupId | 'ltx' | 'tela', id: string, caps: Capabilities | undefined, vision: boolean): { can: Capability[]; quality: string[] } {
  if (caps === undefined) return { can: vision ? ['vision'] : [], quality: [] };
  const { state } = caps;
  if (group === 'image') return { can: caps.edit.models.some((one) => one.id === id) ? ['edit'] : [], quality: [] };
  if (group === 'video' && id === 'video') {
    const longest = Math.max(0, ...Object.keys(state.durations).map(Number).filter(Number.isFinite));
    const largest = Object.values(state.presets).map((one) => one.size).toSorted((a, b) => b[0] * b[1] - a[0] * a[1])[0];
    return { can: [], quality: [...(longest > 0 ? [lengthText(longest)] : []), ...(largest ? [sizeText(largest)] : [])] };
  }
  if (group === 'video' && id === 'ref2va') return { can: [], quality: state.reference_limit > 0 ? [`Up to ${state.reference_limit} references`] : [] };
  if (group === 'music') {
    const most = caps.music?.engines[id]?.seconds[1];
    return { can: [], quality: most === undefined ? [] : [lengthText(most)] };
  }
  if (group === 'upscale' && id === 'h3') {
    const most = Math.max(0, ...(caps.actions?.upscale?.megapixels ?? []));
    return { can: [], quality: most > 0 ? [`Up to ${most} MP`] : [] };
  }
  return { can: vision ? ['vision'] : [], quality: [] };
}

// A card's chips, at most `max`: what it can make, in `capabilityLabels`' order, then what it reaches (ours, then
// Studio's). `vision`: an
// LLM that reads pictures.
export function modelChips(group: ModelGroupId | 'ltx' | 'tela', id: string, caps: Capabilities | undefined, { vision = false, max = 5 } = {}): string[] {
  const facts = factsOf(group, id);
  const more = derived(group, id, caps, vision);
  const can = new Set([...(facts?.can ?? []), ...more.can]);
  const order = Object.keys(capabilityLabels) as Capability[];
  const labels = order.filter((one) => can.has(one)).map((one) => capabilityLabels[one]);
  return [...new Set([...labels, ...(facts?.quality ?? []), ...more.quality])].slice(0, max);
}
