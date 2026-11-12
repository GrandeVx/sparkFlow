import { clipSize, ltxFps, paramValue, type Capabilities, type ParamSpec, type RunFacts } from '@spark-flow/core';

type Params = Readonly<Record<string, string | number | boolean>>;
type Context = {
  // The LTX engine the node runs on, if it runs on one of ours.
  engine?: string | undefined;
  // The ports the node has connected (a port once per edge).
  ports: readonly string[];
  caps?: Capabilities | undefined;
  // An Upscale node's clip: the facts of the run that made it.
  clip?: RunFacts | undefined;
};

const sized = (value: unknown) => {
  const [width, height] = String(value).split('x').map(Number);
  return width !== undefined && height !== undefined && width > 0 && height > 0 ? { width, height } : {};
};
const number = (value: unknown) => (typeof value === 'number' && value > 0 ? value : undefined);

// What a Video, Image or Upscale node would run, as the run statistics describe a run (see core's runFacts), from
// its params as the params bar shows them; null when that cannot be told yet.
export function nodeFacts(type: string, params: Params, specs: Readonly<Record<string, ParamSpec>>, { engine, ports, caps, clip }: Context): RunFacts | null {
  const value = (key: string) => paramValue(params, key, specs[key]);
  const has = (port: string) => ports.includes(port);
  if (type === 'video' && engine !== undefined) {
    const frames = number(value('frames'));
    return { kind: 'video', engine, ...sized(value('size')), ...(frames === undefined ? {} : { frames, seconds: (frames - 1) / ltxFps }), ...(has('first') ? { first: true } : {}), ...(has('last') ? { last: true } : {}), ...(has('refAudios') ? { audio: true } : {}) };
  }
  if (type === 'video') {
    const quality = value('quality');
    const seconds = number(value('seconds'));
    if (caps === undefined || typeof quality !== 'string') return null;
    const size = clipSize(caps, params, true);
    const named = size instanceof Error ? undefined : 'width' in size ? [size.width, size.height] : caps.state.presets[size.preset]?.size;
    const references = ports.filter((port) => port === 'refs' || port === 'refVideos' || port === 'refAudios').length;
    return {
      kind: 'video', engine: references > 0 ? 'ref2va' : quality,
      ...(named === undefined ? {} : { width: named[0], height: named[1] }),
      ...(seconds === undefined ? {} : { seconds }),
      ...(references > 0 ? { references } : {}),
      ...(has('first') ? { first: true } : {}), ...(has('last') ? { last: true } : {}),
    };
  }
  if (type === 'image') {
    const model = value('image_model');
    if (typeof model !== 'string') return null;
    return { kind: has('images') ? 'edit' : 'scout', engine: model, ...sized(value('size')), count: 1 };
  }
  if (type === 'upscale') {
    const backend = value('backend');
    if (typeof backend !== 'string') return null;
    const scale = number(value('scale'));
    const megapixels = number(value('megapixels'));
    const input = clip === undefined ? undefined : { ...(clip.width === undefined ? {} : { width: clip.width }), ...(clip.height === undefined ? {} : { height: clip.height }), ...(clip.seconds === undefined ? {} : { seconds: clip.seconds }) };
    return { kind: 'upscale', engine: backend, ...(backend === 'recavsr' ? (scale === undefined ? {} : { scale }) : megapixels === undefined ? {} : { megapixels }), ...(input === undefined ? {} : { input }) };
  }
  return null;
}
