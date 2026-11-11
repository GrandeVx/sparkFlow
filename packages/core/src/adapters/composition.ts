import { clipSpan, compositionClips, exportSize, exportSizes, soundtrackOnly, soundtrackTake } from '../composition';
import type { FlowNode } from '../flow';
import type { ResolvedEdge } from '../inputs';
import { nodeOptions, paramValue } from '../options';
import type { Capabilities, StudioProbe } from '../studio';
import { defined, rangeValue, settle, type Built } from './shared';

// An `export` job (app/server.py, on the Spark): the clips in the timeline's order, each cut to its trim, joined, at
// the size chosen; the soundtrack, a Music node's take, laid under the whole at the music level where the node sets
// one. `probes`: what Studio's ffprobe says of each clip, by path. Studio's ffmpeg graph reads every clip's sound, so a
// clip without one is refused here, before it would fail there.
export function buildCompositionRequest(
  node: FlowNode,
  edges: readonly ResolvedEdge[],
  probes: Readonly<Record<string, StudioProbe | undefined>>,
  caps: Capabilities,
): Built {
  const clips = compositionClips(node, edges).map((clip) => ({ clip, probe: clip.path === undefined ? undefined : probes[clip.path] }));
  const soundtrack = edges.find((edge) => edge.port === 'soundtrack');
  const take = soundtrack === undefined ? undefined : soundtrackTake(soundtrack.from);
  const errors = [
    ...(clips.length === 0 ? ['Connect at least one video clip'] : []),
    ...clips.flatMap(({ clip, probe }) =>
      probe?.duration == null
        ? [`Studio could not read the length of ${clip.from.name}'s clip`]
        : probe.sound === false
          ? [`${clip.from.name}'s clip has no sound, and Studio's export needs clips with sound`]
          : [],
    ),
    ...(soundtrack !== undefined && take === undefined ? [soundtrackOnly] : []),
  ];
  const first = clips[0]?.probe;
  const [width, height] = exportSize(paramValue(node.params, 'size', exportSizes(first)), first);
  const level = take === undefined ? undefined : rangeValue(node, 'music_db', nodeOptions('composition', caps).ranges['music_db']);
  return settle({ music_db: level }, errors, ({ music_db }) => ({
    kind: 'export',
    params: {
      clips: clips.map(({ clip, probe }) => {
        const duration = probe?.duration ?? 0;
        return { path: clip.path ?? '', ...clipSpan(clip, duration), duration };
      }),
      width,
      height,
      ...(take === undefined ? {} : { soundtrack: { take, ...defined({ music_db }) } }),
    },
  }));
}
