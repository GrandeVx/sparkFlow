import { nodeType, type NodeType } from './nodes';
import type { Capabilities } from './studio';

export type Choice = { value: string | number; label: string; note?: string };
// `default` is the first option; null when Studio offers none (e.g. no picture model installed).
export type ParamSpec = { options: Choice[]; default: Choice['value'] | null };
export type NodeOptions = { params: Record<string, ParamSpec>; limits: Record<string, number> };

const spec = (options: Choice[]): ParamSpec => ({ options, default: options[0]?.value ?? null });
const models = (list: Capabilities['edit']['models']): ParamSpec =>
  spec(list.map((model) => ({ value: model.id, label: model.label, note: model.note })));

function params(type: NodeType, caps: Capabilities, editing: boolean): Record<string, ParamSpec> {
  const { state } = caps;
  switch (type) {
    case 'image':
      // An edit keeps its source picture's size, so only a new picture has a size to pick.
      return editing
        ? { image_model: models(caps.edit.models) }
        : {
            image_model: models(state.image_models),
            preset: spec(
              Object.entries(state.presets).map(([value, preset]) => ({
                value,
                label: `${preset.start[0]}×${preset.start[1]}`,
              })),
            ),
          };
    case 'video':
      return {
        preset: spec(Object.entries(state.presets).map(([value, preset]) => ({ value, label: preset.label }))),
        quality: spec(Object.entries(state.qualities).map(([value, label]) => ({ value, label }))),
        seconds: spec(Object.keys(state.durations).map((seconds) => ({ value: Number(seconds), label: `${seconds} s` }))),
      };
    case 'text':
    case 'upload':
      return {};
  }
}

// The params a node of `type` offers, and its multi-input limits, from Studio's capabilities.
// `editing`: an Image node with pictures connected, which Studio runs as an edit.
export function nodeOptions(type: NodeType, caps: Capabilities, editing = false): NodeOptions {
  const limits = nodeType(type).inputs.flatMap((port) => (port.max ? [[port.id, port.max(caps)] as const] : []));
  return { params: params(type, caps, editing), limits: Object.fromEntries(limits) };
}
