import type { FlowNode } from '../flow';
import type { ResolvedInputs } from '../inputs';
import { lipSyncOn, ltxLipSync, ltxLipSyncSeconds, withLipSyncLine } from '../lipSync';
import { ltxAudioFrames, ltxDefaults, ltxFrames, ltxOptions, ltxProblems } from '../ltx';
import { choose, pathsOf, promptOf, rangeValue, seedOf, settle, type Built } from './shared';

// A Video node's run on an LTX engine (ltx.ts), recorded as sent: a clip with sound, from the prompt and a first frame,
// a last frame and an audio when connected, never a Studio job. `ports`: the node's connected ports; references are
// refused, as are looks. `audioSeconds`: the connected audio's length (what Studio's ffprobe says), or why it is not
// known; the clip is that long. With lip sync, `lead` is the silence at the audio's start, cut before it is sent: the
// clip is as long as the rest, at most ltxLipSyncSeconds, and the prompt gets the lip-sync line.
export function buildLtxRequest(
  node: FlowNode,
  inputs: ResolvedInputs,
  engine: { id: string; label: string },
  ports: readonly string[],
  audioSeconds?: number | Error,
  lead = 0,
): Built {
  const written = promptOf(node, inputs);
  const [first] = pathsOf(inputs, 'first');
  const [last] = pathsOf(inputs, 'last');
  const audios = pathsOf(inputs, 'refAudios');
  const audio = audios.length === 1 ? audios[0] : undefined;
  const lipSync = lipSyncOn(node.params, audio !== undefined);
  const prompt = lipSync && written !== '' ? withLipSyncLine(written) : written;
  const { params, ranges } = ltxOptions(engine, node.params, audio !== undefined);
  // One edge giving two audios counts as two.
  const audioPorts = [...ports.filter((port) => port !== 'refAudios'), ...audios.map(() => 'refAudios')];
  const errors = [...(written === '' ? ['Write a prompt or connect a Text node'] : []), ...ltxProblems(engine.label, audioPorts, (node.looks ?? []).length)];
  const longest = Number(ltxOptions(engine, node.params).params['frames']?.options.at(-1)?.value);
  const fromAudio =
    audio === undefined ? undefined : audioSeconds === undefined ? new Error('The length of the audio is not known') : audioSeconds instanceof Error ? audioSeconds : audioSeconds - (lipSync ? lead : 0);
  const audioFrames = (seconds: number) => {
    if (seconds < 0.1) return new Error('The audio is silent: lip sync finds no sound to follow');
    const frames = ltxAudioFrames(seconds, lipSync ? Math.min(longest, ltxFrames(ltxLipSyncSeconds)) : longest, engine.label);
    return frames instanceof Error && lipSync
      ? new Error(`The audio is ${Math.round(seconds * 10) / 10} s long; lip sync takes up to ${ltxLipSyncSeconds} s at a time: cut it into parts with a Trim node, or turn lip sync off`)
      : frames;
  };
  const negative = node.params['negative'];
  const values = {
    size: choose(node, 'size', params['size']),
    frames: fromAudio === undefined ? choose(node, 'frames', params['frames']) : fromAudio instanceof Error ? fromAudio : audioFrames(fromAudio),
    steps: rangeValue(node, 'steps', ranges['steps']),
    cfg: rangeValue(node, 'cfg', ranges['cfg']),
    modality: rangeValue(node, 'modality', ranges['modality']),
    seed: seedOf(node),
  };
  return settle(values, errors, ({ size, frames, steps, cfg, modality, seed }) => {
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
        cfg: cfg ?? (lipSync ? ltxLipSync.cfg : ltxDefaults.cfg),
        seed,
        ...(first === undefined ? {} : { first }),
        ...(last === undefined ? {} : { last }),
        ...(audio === undefined ? {} : { audio }),
        ...(lipSync ? { modality: modality ?? ltxLipSync.modality, ...(lead > 0 ? { audioStart: lead } : {}) } : {}),
      },
    };
  });
}
