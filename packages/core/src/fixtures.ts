// Test data shared by core and server tests. Not exported from the package index.
import type { Edge, Flow, FlowNode, Generation } from './flow';
import { capabilitiesSchema, type Capabilities } from './studio';

// Trimmed from the live Studio 4.4.1 `/api/state` and `/api/edit/state`.
export const caps: Capabilities = capabilitiesSchema.parse({
  state: {
    version: '4.4.1',
    platform: 'spark',
    platform_label: 'DGX SPARK',
    presets: {
      small: { label: 'Small 864x480 (native)', size: [864, 480], start: [864, 480] },
      native: { label: 'Native 1344x768 (no 2x decoder)', size: [1344, 768], start: [1344, 768] },
      p720: { label: '720p 1280x720 (native)', size: [1280, 720], start: [1280, 736] },
    },
    qualities: { fh8: 'FastH3: 8 passes', fh4: 'FastH3: 4 passes', h3: 'MiniMax H3: 20 passes' },
    durations: { '5': 124, '8': 192, '10': 243, '15': 362 },
    image_models: [{ id: 'qwen', label: 'Qwen 2.1 Turbo', note: '8 steps' }],
    last_frame: true,
    ref2va: true,
    ref_media: true,
    reference_limit: 9,
    reference_video_limit: 3,
    reference_audio_limit: 3,
    reference_total: 12,
    custom: { sides: [256, 2048], pixels: 2088960, steps: [1, 50] },
  },
  edit: {
    ready: true,
    why: '',
    models: [{ id: 'qwen', label: 'Qwen 2.1 Turbo', note: '8 steps' }],
    pictures: 10,
    angle_lora: 'qwen-multiple-angles',
    directions: [{ id: 'front' }, { id: 'back' }],
  },
  // Trimmed from the live `/api/voice/state` and `/api/music/state`.
  voice: {
    available: true,
    why: '',
    label: 'TensorFold CUDA · DGX Spark',
    defaults: { temperature: 1.0, top_p: 0.9, top_k: 30 },
    ranges: { temperature: [0.1, 2.0], top_p: [0.1, 1.0], top_k: [1, 200] },
    text_limit: 6000,
    reference_seconds: [2.0, 60.0],
  },
  music: {
    engine: 'yue2',
    engine_names: { yue2: 'YuE2', music3: 'MiniMax Music 3' },
    engines: {
      yue2: { available: true, why: '', defaults: {}, ranges: {}, seconds: [10, 300], caption_limit: 2000, lyrics_limit: 6000 },
      music3: {
        available: true,
        why: '',
        defaults: { steps: 30, dit_cfg: 1.7, ar_cfg: 1.5, top_k: 50 },
        ranges: { steps: [8, 60], dit_cfg: [1.0, 5.0], ar_cfg: [1.0, 5.0], top_k: [1, 500] },
        seconds: [10, 300],
        caption_limit: 2000,
        lyrics_limit: 6000,
      },
    },
  },
  // Trimmed from the live `/api/actions` on the Spark (2026-11-11).
  actions: {
    upscale: {
      title: 'Upscale',
      ready: true,
      why: '',
      lora_name: 'Video Upscaler LoRA',
      megapixels: [1.0, 2.0, 3.0, 4.0],
      megapixel: 2.0,
      recavsr_ready: true,
      recavsr_why: '',
    },
  },
  // Trimmed from the live `/api/loras` on the Spark (2026-11-11).
  loras: [
    lora('vh5tape-vhs', 'VH5 Tape (VHS)', { trigger: 'vh5tape', strength: 1.0, range: [0.7, 1.0], styles: { 'Light wear': 'lightly worn VHS tape with slight analog noise.' } }),
    lora('orbit-360', '360° Orbit', { needs: 'first-last', range: [0.5, 1.2], same_first_last: true }),
    lora('transformation', 'Transformation', { needs: 'first-last', trigger: 'Tr@nsf0rmation_style', range: [1.0, 1.2] }),
    lora('anime-slider', 'Anime Slider', { strength: 3.0, range: [-5.0, 5.0] }),
    lora('realism-people', 'Realism People', { trigger: 'r34l1sm', range: [0.6, 1.2] }),
    lora('combat-base-v2', 'Combat Base V2', { range: [0.5, 1.0] }),
    lora('turnaround', 'Turnaround', { status: 'action', needs: 'action' }),
    lora('character-swap', 'Character Swap', { needs: 'source-video' }),
    lora('keyframe-animation', 'Keyframe Animation', { status: 'gated', needs: 'reference' }),
    lora('qwen-multiple-angles', 'Multiple Angles (image)', { target: 'image', needs: 'image', base: 'Qwen-Image-2.1' }),
    lora('wushu-action', 'Wushu Action', { installed: false, usable: false }),
  ],
});

function lora(id: string, name: string, extra: Record<string, unknown>) {
  return { id, name, category: ['camera'], base: 'MiniMax H3', status: 'ready', installed: true, usable: true, needs: 'text', strength: 1.0, styles: {}, trigger: '', ...extra };
}

export function okGeneration(id: string, assets: Generation['assets']): Generation {
  return { id, createdAt: '2026-11-10T10:00:00.000Z', status: 'ok', request: { kind: 'scout', params: {} }, assets, };
}

export function node(id: string, type: FlowNode['type'], extra: Partial<FlowNode> = {}): FlowNode {
  return { id, type, name: id, position: { x: 0, y: 0 }, prompt: '', params: {}, generations: [], ...extra };
}

// A Character node with `pictures` (face, front, back), and a Place node with a plate, both from the library.
export function characterNode(id: string, name: string, pictures: string[], voice?: string): FlowNode {
  const [face, front, back] = pictures;
  const slots = { ...(face && { face }), ...(front && { front }), ...(back && { back }) };
  const entry = { kind: 'character' as const, id: `e-${id}`, name, description: 'A woman in a red coat.', pictures: slots, updatedAt: '2026-11-10T10:00:00.000Z' };
  return node(id, 'character', { name, entry: voice === undefined ? entry : { ...entry, voice } });
}
export function placeNode(id: string, name: string, plate: string): FlowNode {
  const entry = { kind: 'place' as const, id: `e-${id}`, name, description: 'A tiled kitchen at dawn', pictures: { plate }, updatedAt: '2026-11-10T10:00:00.000Z' };
  return node(id, 'place', { name, entry });
}

// An Image node with one picture `<id>.png`.
export function pictureNode(id: string): FlowNode {
  return node(id, 'image', { generations: [okGeneration(`g-${id}`, [{ type: 'image', path: `scouts/${id}.png` }])] });
}

export function edge(from: string, to: string, port: string): Edge {
  return { id: `${from}-${to}-${port}`, from: { node: from }, to: { node: to, port } };
}

export function flow(nodes: FlowNode[], edges: Edge[] = [], id = 'f1'): Flow {
  return {
    schema: 1,
    id,
    name: 'Test',
    updatedAt: '2026-11-10T10:00:00.000Z',
    rev: 0,
    studioVersion: null,
    viewport: { x: 0, y: 0, zoom: 1 },
    nodes,
    edges,
  };
}
