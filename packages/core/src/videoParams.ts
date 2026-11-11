import type { FlowNode } from './flow';
import { nodeOptions, paramValue } from './options';
import type { Capabilities } from './studio';
import { megapixelText, videoSize } from './videoSize';

type Params = FlowNode['params'];
export type ClipSize = { preset: string } | { preset: 'custom'; width: number; height: number };

// The size a Video node's clip is asked at: a named preset as Studio serves it (a node from before sizes were chosen
// by shape, or a Studio without custom sizes), else the node's shape and megapixels as `preset: "custom"`.
// `plain`: no passes set by hand and no looks. Such a clip at a size of a named preset Studio renders as it is
// (`start`, its first picture, the same size) is asked by that name, so Studio can say how long it takes
// (app/server.py estimate_time() measures no custom size). Never `sharp`: Studio runs its QA gate on a clip asked
// by that name (app/server.py, the `preset == "sharp"` branch after rendering), which a plain custom clip does not get.
export function clipSize(caps: Capabilities, params: Params, plain: boolean): ClipSize | Error {
  const specs = nodeOptions('video', caps, false, params).params;
  if (caps.state.custom === undefined) {
    const preset = paramValue(params, 'preset', specs['preset']);
    return preset === null ? new Error('Studio offers no size here') : { preset: String(preset) };
  }
  const megapixels = paramValue(params, 'megapixels', specs['megapixels']);
  if (megapixels === null) return new Error('Studio offers no size here');
  if (typeof megapixels === 'string') return { preset: megapixels };
  const { width, height } = videoSize(String(paramValue(params, 'aspect', specs['aspect'])), megapixels);
  const same = (size: readonly [number, number]) => size[0] === width && size[1] === height;
  const named = plain ? Object.entries(caps.state.presets).find(([id, preset]) => id !== 'sharp' && same(preset.size) && same(preset.start))?.[0] : undefined;
  return named === undefined ? { preset: 'custom', width, height } : { preset: named };
}

// The megapixels a node runs at instead of its own, when Studio's limits no longer take its own; else null.
export function sizeFallback(caps: Capabilities, params: Params): number | null {
  const own = params['megapixels'];
  if (typeof own !== 'number' || caps.state.custom === undefined) return null;
  const used = paramValue(params, 'megapixels', nodeOptions('video', caps, false, params).params['megapixels']);
  return typeof used === 'number' && used !== own ? used : null;
}

// Why the size shown is not the one the node holds, in a quiet line; null when it is.
export function sizeNote(caps: Capabilities, params: Params): string | null {
  if (caps.state.custom === undefined) return 'Studio offers no custom sizes now: using its named sizes';
  const used = sizeFallback(caps, params);
  return used === null ? null : `Studio's limit is lower now: using ${megapixelText(used)} MP`;
}

// What the node connects, as far as Studio's estimate tells clips apart.
export type EstimateInputs = { first: boolean; references: number; media: boolean };

// The body of `POST /api/estimate` for the clip the node would ask for, or null when Studio measures no time for it
// (a custom size, passes set by hand, looks: app/server.py estimate_time()).
export function estimateBody(caps: Capabilities, node: FlowNode, inputs: EstimateInputs): Record<string, string | number | boolean> | null {
  const plain = (node.params['steps'] === undefined || node.params['steps'] === '') && (node.looks ?? []).length === 0;
  const size = plain && node.type === 'video' ? clipSize(caps, node.params, true) : null;
  if (size === null || size instanceof Error || size.preset === 'custom') return null;
  const specs = nodeOptions('video', caps, false, node.params).params;
  const quality = paramValue(node.params, 'quality', specs['quality']);
  const seconds = paramValue(node.params, 'seconds', specs['seconds']);
  if (quality === null || seconds === null) return null;
  return {
    kind: 'video',
    preset: size.preset,
    quality,
    seconds,
    text_only: !inputs.first && inputs.references === 0,
    referenced: inputs.references > 0,
    ref_media: inputs.media,
    references: inputs.references,
  };
}
