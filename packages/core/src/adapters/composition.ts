import { clipSpan, compositionClips, exportSize, exportSizes, soundtrackOnly, soundtrackTake } from '../composition';
import type { FlowNode } from '../flow';
import type { ResolvedEdge } from '../inputs';
import { nodeOptions, paramValue } from '../options';
import type { Capabilities, StudioProbe } from '../studio';
import { defined, rangeValue, settle, type Built } from './shared';

// The frame rate Studio's export is made at.
const frameRate = 24;

// An `export` job (app/server.py, on the Spark): the clips in the timeline's order, each cut to its trim, joined, at
// the size chosen; the soundtrack, a Music node's take, laid under the whole at the music level where the node sets
// one. `probes`: what Studio's ffprobe says of each clip, by path, or why it could not say. Studio's ffmpeg graph reads
// every clip's sound, so a clip without one (or not known to have one) is refused here, before it would fail there.
export function buildCompositionRequest(
  node: FlowNode,
  edges: readonly ResolvedEdge[],
  probes: Readonly<Record<string, StudioProbe | Error | undefined>>,
  caps: Capabilities,
): Built {
  const clips = compositionClips(node, edges).map((clip) => ({ clip, probe: clip.path === undefined ? undefined : probes[clip.path] }));
  const soundtrack = edges.find((edge) => edge.port === 'soundtrack');
  const take = soundtrack === undefined ? undefined : soundtrackTake(soundtrack.from);
  const errors = [
    ...(clips.length === 0 ? ['Connect at least one video clip'] : []),
    ...clips.flatMap(({ clip, probe }) => {
      const name = clip.from.name;
      if (probe instanceof Error) return [`Studio could not read ${name}'s clip: ${probe.message}`];
      if (probe?.duration == null) return [`Studio could not read the length of ${name}'s clip`];
      if (probe.sound !== true) return [`${name}'s clip has no sound, and Studio's export needs clips with sound`];
      const span = clipSpan(clip, probe.duration);
      return span.out - span.in < 1 / frameRate ? [`${name}'s clip is shorter than one frame`] : [];
    }),
    ...(soundtrack !== undefined && take === undefined ? [soundtrackOnly] : []),
  ];
  const first = clips[0]?.probe instanceof Error ? undefined : clips[0]?.probe;
  const [width, height] = exportSize(paramValue(node.params, 'size', exportSizes(first)), first);
  const level = take === undefined ? undefined : rangeValue(node, 'music_db', nodeOptions('composition', caps).ranges['music_db']);
  return settle({ music_db: level }, errors, ({ music_db }) => ({
    kind: 'export',
    params: {
      clips: clips.map(({ clip, probe }) => {
        const duration = probe instanceof Error ? 0 : (probe?.duration ?? 0);
        return { path: clip.path ?? '', ...clipSpan(clip, duration), duration };
      }),
      width,
      height,
      ...(take === undefined ? {} : { soundtrack: { take, ...defined({ music_db }) } }),
    },
  }));
}
