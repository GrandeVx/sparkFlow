import type { FlowNode } from '../flow';
import type { ResolvedInputs } from '../inputs';
import { ltxAudioFrames, ltxDefaults, ltxOptions, ltxProblems } from '../ltx';
import { choose, pathsOf, promptOf, rangeValue, seedOf, settle, type Built } from './shared';

// A Video node's run on an LTX engine (ltx.ts), recorded as sent: a clip with sound, from the prompt and a first frame,
// a last frame and an audio when connected, never a Studio job. `ports`: the node's connected ports; references are
// refused, as are looks. `audioSeconds`: the connected audio's length (what Studio's ffprobe says), or why it is not
// known; the clip is that long.
export function buildLtxRequest(
  node: FlowNode,
  inputs: ResolvedInputs,
  engine: { id: string; label: string },
  ports: readonly string[],
  audioSeconds?: number | Error,
): Built {
  const prompt = promptOf(node, inputs);
  const [first] = pathsOf(inputs, 'first');
  const [last] = pathsOf(inputs, 'last');
  const audios = pathsOf(inputs, 'refAudios');
  const audio = audios.length === 1 ? audios[0] : undefined;
  const { params, ranges } = ltxOptions(engine, node.params);
  // One edge giving two audios counts as two.
  const audioPorts = [...ports.filter((port) => port !== 'refAudios'), ...audios.map(() => 'refAudios')];
  const errors = [...(prompt === '' ? ['Write a prompt or connect a Text node'] : []), ...ltxProblems(engine.label, audioPorts, (node.looks ?? []).length)];
  const longest = Number(params['frames']?.options.at(-1)?.value);
  const fromAudio = audio === undefined ? undefined : audioSeconds === undefined ? new Error('The length of the audio is not known') : audioSeconds;
  const negative = node.params['negative'];
  const values = {
    size: choose(node, 'size', params['size']),
    frames: fromAudio === undefined ? choose(node, 'frames', params['frames']) : fromAudio instanceof Error ? fromAudio : ltxAudioFrames(fromAudio, longest, engine.label),
    steps: rangeValue(node, 'steps', ranges['steps']),
    cfg: rangeValue(node, 'cfg', ranges['cfg']),
    seed: seedOf(node),
  };
  return settle(values, errors, ({ size, frames, steps, cfg, seed }) => {
    const [width = 0, height = 0] = String(size).split('x').map(Number);
    return {
      kind: 'video',
      target: 'ltx',
      params: {
        engine: engine.id,
        prompt,
        negative: typeof negative === 'string' ? negative.trim() : '',
        width,
        height,
        frames: Number(frames),
        steps: steps ?? ltxDefaults.steps,
        cfg: cfg ?? ltxDefaults.cfg,
        seed,
        ...(first === undefined ? {} : { first }),
        ...(last === undefined ? {} : { last }),
        ...(audio === undefined ? {} : { audio }),
      },
    };
  });
}
