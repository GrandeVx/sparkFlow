import { nodeType, type NodeType } from './nodes';
import type { Capabilities } from './studio';

export type Choice = { value: string | number; label: string; note?: string };
// `default` is the first option; null when Studio offers none (e.g. no picture model installed).
export type ParamSpec = { options: Choice[]; default: Choice['value'] | null };
// A number param: `default` null means Studio picks when the node sends none.
export type RangeSpec = { min: number; max: number; default: number | null; integer: boolean };
// `ranges`: number params. `chars`: the most characters a text port's text (with the node's own) may have.
export type NodeOptions = {
  params: Record<string, ParamSpec>;
  ranges: Record<string, RangeSpec>;
  limits: Record<string, number>;
  chars: Record<string, number>;
};
type Params = Readonly<Record<string, string | number | boolean>>;

// The param that names a node's model: shown top right on the node and chosen in the model picker.
// For Video it is Studio's `quality`, which picks the engine (FastH3 at 4, 8 or 20 passes, or MiniMax H3).
export const modelParam: Partial<Record<NodeType, string>> = { image: 'image_model', video: 'quality' };

// Hard-coded: Studio serves no list of picture sizes, its own page writes them down. These are the sizes of
// app/static/index.html's "The picture" (Size); app/server.py build() takes any width and height that are
// multiples of 16 from 256 to 2048 for a scout.
export const pictureSizes: Choice[] = [
  { value: '1344x768', label: '16:9', note: '1344 × 768' },
  { value: '1664x928', label: '16:9 large', note: '1664 × 928' },
  { value: '1024x1024', label: '1:1', note: '1024 × 1024' },
  { value: '768x1344', label: '9:16', note: '768 × 1344' },
];

// Hard-coded likewise: the sizes of an edit's result on app/static/edit.js ("Size of the result"). "source" keeps the
// edited picture's size; a number asks for about that many pixels squared, in the picture's shape
// (app/picture_edit.py build(): `size: "model"` and `resolution`, a multiple of 32 from 512 to 1536).
export const editSizes: Choice[] = [
  { value: 'source', label: 'Same size', note: "The edited picture's own size" },
  { value: 768, label: '≈768 px', note: 'About 768 × 768 pixels, faster' },
  { value: 1024, label: '≈1024 px', note: 'About 1024 × 1024 pixels' },
  { value: 1280, label: '≈1280 px', note: 'About 1280 × 1280 pixels, slower' },
];

// The value a node uses for `name`: its own while Studio still offers it, else Studio's default; null when Studio
// offers none. The params bar shows it and the adapter sends it, so what is shown is what runs.
export function paramValue(
  params: Params,
  name: string,
  spec: ParamSpec | undefined,
): Choice['value'] | null {
  const own = params[name];
  return spec?.options.find((option) => option.value === own)?.value ?? spec?.default ?? null;
}

const spec = (options: Choice[]): ParamSpec => ({ options, default: options[0]?.value ?? null });
const models = (list: Capabilities['edit']['models']): Choice[] =>
  list.map((model) => ({ value: model.id, label: model.label, note: model.note }));

// The models an edit can use: Studio's list, and Qwen 2.1 Full when the edit says its base model is installed,
// which app/picture_edit.py build() runs as Qwen with `base`.
function editModels(caps: Capabilities): Choice[] {
  const full = caps.edit.base ? caps.state.image_models.filter((model) => model.id === 'qwen-full') : [];
  return models([...caps.edit.models, ...full]);
}

// "FastH3: 8 passes, sparse attention" -> "FastH3: 8 passes", noted "sparse attention".
function quality([value, text]: [string, string]): Choice {
  const [label = text, ...rest] = text.split(', ');
  return rest.length > 0 ? { value, label, note: rest.join(', ') } : { value, label };
}

function params(type: NodeType, caps: Capabilities, editing: boolean): Record<string, ParamSpec> {
  const { state } = caps;
  switch (type) {
    case 'image':
      return editing
        ? { image_model: spec(editModels(caps)), size: spec(editSizes) }
        : { image_model: spec(models(state.image_models)), size: spec(pictureSizes) };
    case 'video':
      return {
        quality: spec(Object.entries(state.qualities).map(quality)),
        preset: spec(
          Object.entries(state.presets).map(([value, preset]) => ({
            value,
            label: `${preset.size[0]}×${preset.size[1]}`,
            note: preset.label,
          })),
        ),
        seconds: spec(Object.keys(state.durations).map((seconds) => ({ value: Number(seconds), label: `${seconds}s` }))),
      };
    case 'music': {
      const music = caps.music;
      const engines = Object.entries(music?.engines ?? {})
        .filter(([, engine]) => engine.available)
        .map(([value]) => ({ value, label: music?.engine_names[value] ?? value }))
        // Studio's default first, so it is the default here too.
        .toSorted((a, b) => Number(b.value === music?.engine) - Number(a.value === music?.engine));
      return { engine: spec(engines) };
    }
    case 'tts':
    case 'llm':
    case 'text':
    case 'upload':
      return {};
  }
}

// The song engine a Music node uses (see paramValue), and Studio's state of it.
export function musicEngine(caps: Capabilities, chosen: Params) {
  const engine = paramValue(chosen, 'engine', params('music', caps, false)['engine']);
  return engine === null ? undefined : caps.music?.engines[String(engine)];
}

// Studio's sampling settings: its defaults and ranges. Integer ones are those it reads with int() (app/voice.py and
// app/music.py checked()).
const integers = new Set(['top_k', 'steps']);
function sampling(state: { defaults: Record<string, number>; ranges: Record<string, [number, number]> } | undefined) {
  return Object.fromEntries(
    Object.entries(state?.ranges ?? {}).map(([name, [min, max]]) => [
      name,
      { min, max, default: state?.defaults[name] ?? null, integer: integers.has(name) },
    ]),
  );
}

function ranges(type: NodeType, caps: Capabilities, chosen: Params): Record<string, RangeSpec> {
  if (type === 'tts') return sampling(caps.voice);
  if (type !== 'music') return {};
  const engine = musicEngine(caps, chosen);
  if (engine === undefined) return {};
  const [min, max] = engine.seconds;
  // Studio serves no default length; a song sent without one is 60 s long (app/music.py checked()).
  return { seconds: { min, max, default: null, integer: false }, ...sampling(engine) };
}

function chars(type: NodeType, caps: Capabilities, chosen: Params): Record<string, number> {
  if (type === 'tts') return caps.voice === undefined ? {} : { text: caps.voice.text_limit };
  const engine = type === 'music' ? musicEngine(caps, chosen) : undefined;
  return engine === undefined ? {} : { caption: engine.caption_limit, lyrics: engine.lyrics_limit };
}

// The params a node of `type` offers, and its multi-input limits, from Studio's capabilities.
// `editing`: an Image node with pictures connected, which Studio runs as an edit. `chosen`: the node's params, where
// they change what is offered (a Music node's engine).
export function nodeOptions(type: NodeType, caps: Capabilities, editing = false, chosen: Params = {}): NodeOptions {
  const limits = nodeType(type).inputs.flatMap((port) => (port.max ? [[port.id, port.max(caps)] as const] : []));
  return {
    params: params(type, caps, editing),
    ranges: ranges(type, caps, chosen),
    limits: Object.fromEntries(limits),
    chars: chars(type, caps, chosen),
  };
}
