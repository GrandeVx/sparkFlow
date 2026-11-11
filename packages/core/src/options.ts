import { nodeType, type NodeType } from './nodes';
import type { Capabilities } from './studio';
import { defaultMegapixels, presetSize, videoAspects, videoSizes } from './videoSize';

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
// For Upscale it is the method, `backend`.
export const modelParam: Partial<Record<NodeType, string>> = { image: 'image_model', video: 'quality', upscale: 'backend' };

// The picture model the user added to Studio on the Spark, which makes large pictures.
export const h3ImageModel = 'minimax-h3-image';

// The width and height a scout takes (app/server.py build(), on the Spark): multiples of 16 from 256 to 2048; for
// MiniMax H3 Image multiples of 32 up to 5472 a side and at most 17 million pixels.
export function pictureSizeFits(model: string, width: number, height: number): boolean {
  const h3 = model === h3ImageModel;
  const [most, multiple] = h3 ? [5472, 32] : [2048, 16];
  const side = (one: number) => one % multiple === 0 && one >= 256 && one <= most;
  return side(width) && side(height) && (!h3 || width * height <= 17_000_000);
}

// Hard-coded: Studio serves no list of picture sizes, its own page writes them down. The ones not `large` are the
// sizes of app/static/index.html's "The picture" (Size); the `large` ones, grouped by shape among them, are for
// MiniMax H3 Image only (the user measured 2048 × 2048, 4096 × 2304 and 4096 × 4096 on the Spark). A model is
// offered those of its sizes that pictureSizeFits.
const sizeTable: { width: number; height: number; label: string; large?: true }[] = [
  { width: 1344, height: 768, label: '16:9' },
  { width: 1664, height: 928, label: '16:9 large' },
  { width: 2048, height: 1152, label: '16:9 2K', large: true },
  { width: 4096, height: 2304, label: '16:9 4K', large: true },
  { width: 1024, height: 1024, label: '1:1' },
  { width: 2048, height: 2048, label: '1:1 2K', large: true },
  { width: 4096, height: 4096, label: '1:1 4K', large: true },
  { width: 768, height: 1344, label: '9:16' },
  { width: 1152, height: 2048, label: '9:16 2K', large: true },
  { width: 2304, height: 4096, label: '9:16 4K', large: true },
];

// The sizes a scout with `model` is offered: "1344x768", noted with its pixels and megapixels.
export function pictureSizes(model: string | null): Choice[] {
  return sizeTable
    .filter((size) => (!size.large || model === h3ImageModel) && pictureSizeFits(model ?? '', size.width, size.height))
    .map(({ width, height, label }) => ({
      value: `${width}x${height}`,
      label,
      note: `${width} × ${height} · ${((width * height) / 1e6).toFixed(1)} MP`,
    }));
}

// Hard-coded likewise: the sizes of an edit's result on app/static/edit.js ("Size of the result"). "source" keeps the
// edited picture's size; a number asks for about that many pixels squared, in the picture's shape
// (app/picture_edit.py build(): `size: "model"` and `resolution`, a multiple of 32 from 512 to 1536).
export const editSizes: Choice[] = [
  { value: 'source', label: 'Same size', note: "The edited picture's own size" },
  { value: 768, label: '≈768 px', note: 'About 768 × 768 pixels, faster' },
  { value: 1024, label: '≈1024 px', note: 'About 1024 × 1024 pixels' },
  { value: 1280, label: '≈1280 px', note: 'About 1280 × 1280 pixels, slower' },
];

// Whether a "WxH" size is at most 16 megapixels, the most a MiniMax H3 Image edit takes.
const editable = (size: string) => size.split('x').map(Number).reduce((a, b) => a * b, 1) <= 16_000_000;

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

// Hard-coded: Studio names neither upscale method nor serves their scales and colour fixes (app/actions.py build()).
// "h3" is MiniMax H3 with Studio's "Video Upscaler LoRA". `ready` and `why` are Studio's: when the action as a whole
// is not ready Studio hides it, so neither method is; without Studio's actions at all, we say we could not read them.
export function upscaleMethods(caps: Capabilities): { id: string; label: string; note: string; ready: boolean; why: string }[] {
  const upscale = caps.actions?.upscale;
  const unread = "Could not read Studio's upscale methods";
  const whole = upscale === undefined ? unread : upscale.ready ? '' : upscale.why || 'Studio does not offer upscaling now';
  return [
    {
      id: 'recavsr',
      label: 'ReCaVSR',
      note: '2x or 4x, keeps the frame rate and sound',
      ready: whole === '' && upscale?.recavsr_ready === true,
      why: whole || upscale?.recavsr_why || 'Not installed',
    },
    { id: 'h3', label: 'H3 Upscaler', note: upscale?.lora_name ?? 'Video Upscaler LoRA', ready: whole === '', why: whole },
  ];
}
const scales: Choice[] = [
  { value: 2, label: '2x' },
  { value: 4, label: '4x', note: 'Up to 3840 × 2160 in all' },
];
const colourFixes: Choice[] = [
  { value: 'wavelet', label: 'Wavelet', note: 'Colour fix: keeps the colours of the source' },
  { value: 'adain', label: 'AdaIN', note: 'Colour fix: matches the overall colour' },
  { value: 'none', label: 'No colour fix' },
];

function upscaleParams(caps: Capabilities, chosen: Params): Record<string, ParamSpec> {
  const backend = spec(upscaleMethods(caps).filter((method) => method.ready).map(({ id, label, note }) => ({ value: id, label, note })));
  const method = paramValue(chosen, 'backend', backend);
  if (method === 'recavsr') return { backend, scale: spec(scales), color_fix: spec(colourFixes) };
  const upscale = caps.actions?.upscale;
  const megapixels = (upscale?.megapixels ?? [])
    .map((value) => ({ value, label: `${value} MP` }))
    // Studio's default first, so it is the default here too.
    .toSorted((a, b) => Number(b.value === upscale?.megapixel) - Number(a.value === upscale?.megapixel));
  return method === 'h3' ? { backend, megapixels: spec(megapixels) } : { backend };
}

function params(type: NodeType, caps: Capabilities, editing: boolean, chosen: Params): Record<string, ParamSpec> {
  const { state } = caps;
  switch (type) {
    case 'image': {
      if (editing) {
        const model = spec(editModels(caps));
        // MiniMax H3 Image edits at the first picture's size unless one is asked for, up to 16 megapixels (Studio's
        // note in /api/edit/state): its picture sizes that fit, after "the same".
        const h3 = paramValue(chosen, 'image_model', model) === h3ImageModel;
        const same = { value: 'source', label: 'Same as the picture', note: "The edited picture's own size and shape" };
        const sizes = h3 ? [same, ...pictureSizes(h3ImageModel).filter((one) => editable(String(one.value)))] : editSizes;
        return { image_model: model, size: spec(sizes) };
      }
      const model = spec(models(state.image_models));
      const chosenModel = paramValue(chosen, 'image_model', model);
      return { image_model: model, size: spec(pictureSizes(chosenModel === null ? null : String(chosenModel))) };
    }
    case 'upscale':
      return upscaleParams(caps, chosen);
    case 'video': {
      const qualities = spec(Object.entries(state.qualities).map(quality));
      const seconds = spec(Object.keys(state.durations).map((one) => ({ value: Number(one), label: `${one}s` })));
      const named = Object.entries(state.presets).map(([value, preset]) => ({
        value,
        label: `${preset.size[0]} × ${preset.size[1]}`,
        note: preset.label,
      }));
      // Without custom sizes, Studio's named presets (see sizeNote, videoParams.ts).
      if (state.custom === undefined) return { quality: qualities, preset: spec(named), seconds };
      // A node from before sizes were chosen by shape keeps its named preset, offered first and sent as it is, until
      // a shape or another size is chosen.
      const stored = state.presets[String(chosen['preset'])];
      const kept = chosen['aspect'] === undefined ? named.filter((option) => option.value === chosen['preset']) : [];
      const mapped = stored ? presetSize(stored.size) : { aspect: '16:9', megapixels: defaultMegapixels };
      const aspects = videoAspects.map((value) => ({ value, label: value }));
      const aspect = { options: aspects, default: mapped.aspect };
      const sizes = videoSizes(String(paramValue(chosen, 'aspect', aspect)), state.custom);
      // The largest size Studio takes up to the node's own megapixels (or its preset's, or 1.0 MP), else the smallest.
      const own = chosen['megapixels'];
      const target = typeof own === 'number' ? own : mapped.megapixels;
      const fitting = sizes.filter((size) => Number(size.value) <= target).at(-1) ?? sizes[0];
      const [preset] = kept;
      const megapixels = { options: [...kept, ...sizes], default: preset && own === undefined ? preset.value : (fitting?.value ?? null) };
      return { quality: qualities, aspect, megapixels, seconds };
    }
    case 'music': {
      const music = caps.music;
      const engines = Object.entries(music?.engines ?? {})
        .filter(([, engine]) => engine.available)
        .map(([value]) => ({ value, label: music?.engine_names[value] ?? value }))
        // Studio's default first, so it is the default here too.
        .toSorted((a, b) => Number(b.value === music?.engine) - Number(a.value === music?.engine));
      return { engine: spec(engines) };
    }
    // Its size depends on its first clip: exportSizes (composition.ts).
    case 'composition':
    case 'tts':
    case 'llm':
    case 'text':
    case 'upload':
    case 'character':
    case 'place':
      return {};
  }
}

// The song engine a Music node uses (see paramValue), and Studio's state of it.
export function musicEngine(caps: Capabilities, chosen: Params) {
  const engine = paramValue(chosen, 'engine', params('music', caps, false, chosen)['engine']);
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

// The passes a clip runs with no `steps` set: its engine's ("FastH3: 8 passes"), or with references MiniMax H3
// Ref2VA's 20, which takes no engine setting (app/server.py build(), and the job's `passes`); null when unknown.
export const referenceSteps = 20;
export function engineSteps(caps: Capabilities, chosen: Params, referenced: boolean): number | null {
  if (referenced) return referenceSteps;
  const engine = paramValue(chosen, 'quality', params('video', caps, false, chosen)['quality']);
  const passes = /(\d+) passes/.exec(caps.state.qualities[String(engine)] ?? '')?.[1];
  return passes === undefined ? null : Number(passes);
}

// What a Video node says it runs: the engine and the passes it will really run. With references that is MiniMax H3
// Ref2VA, which takes no engine setting; passes set by hand win over the engine's. Null when Studio offers no engine.
export function clipEngine(caps: Capabilities, chosen: Params, referenced: boolean): string | null {
  const spec = params('video', caps, false, chosen)['quality'];
  const label = spec?.options.find((option) => option.value === paramValue(chosen, 'quality', spec))?.label;
  const name = referenced ? 'MiniMax H3 Ref2VA' : label?.split(':')[0];
  const own = Number(chosen['steps']);
  const passes = Number.isInteger(own) && own > 0 ? own : engineSteps(caps, chosen, referenced);
  return name === undefined ? null : passes === null ? name : `${name}: ${passes} passes`;
}

function ranges(type: NodeType, caps: Capabilities, chosen: Params): Record<string, RangeSpec> {
  if (type === 'tts') return sampling(caps.voice);
  const custom = caps.state.custom;
  if (type === 'video') {
    if (custom === undefined) return {};
    const [min, max] = custom.steps;
    return { steps: { min, max, default: engineSteps(caps, chosen, false), integer: true } };
  }
  // Hard-coded: Studio serves no range for H3's re-draw (app/actions.py build(): 0 to 0.4, 0.1 tested).
  if (type === 'upscale') {
    const h3 = paramValue(chosen, 'backend', upscaleParams(caps, chosen)['backend']) === 'h3';
    return h3 ? { denoise: { min: 0, max: 0.4, default: 0.1, integer: false } } : {};
  }
  // Hard-coded: Studio serves no range for the song under an export, only its default (`music_db` of
  // /api/music/state); its export check refuses a level outside -30 to 0 dB.
  if (type === 'composition') return { music_db: { min: -30, max: 0, default: caps.music?.music_db ?? null, integer: false } };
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

// Why an Image node with pictures connected runs another model than the one chosen: Studio's edit takes only some
// ("MiniMax H3 Image cannot edit pictures; this run uses Qwen 2.1 Turbo"). Null when it runs the one chosen.
export function editModelNotice(caps: Capabilities, chosen: Params): string | null {
  const own = caps.state.image_models.find((model) => model.id === chosen['image_model']);
  const spec = params('image', caps, true, chosen)['image_model'];
  const used = spec?.options.find((option) => option.value === paramValue(chosen, 'image_model', spec));
  const asked = chosen['image_model'];
  if (typeof asked !== 'string' || used === undefined || used.value === asked) return null;
  return own === undefined
    ? `${asked} is not installed in Studio; this run uses ${used.label}`
    : `${own.label} cannot edit pictures; this run uses ${used.label}`;
}

// The node's params with `key` set to `value`. A Video node's engine brings its own passes: a change of engine
// clears the passes set by hand, as Studio's own page does.
export function withParam(type: NodeType, chosen: Params, key: string, value: string | number | boolean): Record<string, string | number | boolean> {
  const cleared = type === 'video' && key === 'quality' && chosen['quality'] !== value;
  const rest = Object.fromEntries(Object.entries(chosen).filter(([name]) => !(cleared && name === 'steps')));
  return { ...rest, [key]: value };
}

// The params a node of `type` offers, and its multi-input limits, from Studio's capabilities.
// `editing`: an Image node with pictures connected, which Studio runs as an edit. `chosen`: the node's params, where
// they change what is offered (an Image node's model, a Music node's engine, an Upscale node's method).
export function nodeOptions(type: NodeType, caps: Capabilities, editing = false, chosen: Params = {}): NodeOptions {
  const limits = nodeType(type).inputs.flatMap((port) => (port.max ? [[port.id, port.max(caps)] as const] : []));
  return {
    params: params(type, caps, editing, chosen),
    ranges: ranges(type, caps, chosen),
    limits: Object.fromEntries(limits),
    chars: chars(type, caps, chosen),
  };
}
