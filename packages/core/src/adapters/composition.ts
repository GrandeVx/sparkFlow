import { clipSound, clipSpan, compositionClips, compositionTracks, duckDepth, exportSize, exportSizes, isSong, trackLevel } from '../composition';
import type { FlowNode } from '../flow';
import type { ResolvedEdge } from '../inputs';
import type { Mix } from '../mix';
import { paramValue } from '../options';
import type { Capabilities, StudioProbe } from '../studio';
import type { Built } from './shared';

// The frame rate Studio's export is made at.
const frameRate = 24;

// An `export` job (app/server.py, on the Spark): the clips in the timeline's order, each cut to its trim, joined, at
// the size chosen. `probes`: what Studio's ffprobe says of each clip and sound, by path, or why it could not say.
// Studio's ffmpeg graph reads every clip's sound, so a clip without one (or not known to have one) is refused here,
// before it would fail there. With audio tracks, or the clips' sound lowered or muted, the request carries a `mix`,
// which our server makes once the export is done (it is not sent to Studio); `caps` gives Studio's song levels.
export function buildCompositionRequest(
  node: FlowNode,
  edges: readonly ResolvedEdge[],
  probes: Readonly<Record<string, StudioProbe | Error | undefined>>,
  caps: Capabilities,
): Built {
  const known = (path: string | undefined) => {
    const probe = path === undefined ? undefined : probes[path];
    return probe instanceof Error ? undefined : probe;
  };
  const clips = compositionClips(node, edges).map((clip) => ({ clip, probe: clip.path === undefined ? undefined : probes[clip.path] }));
  const tracks = compositionTracks(node, edges);
  const sound = clipSound(node.params);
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
    ...tracks.flatMap((track) => {
      if (track.mute) return [];
      const probe = track.path === undefined ? undefined : probes[track.path];
      if (probe instanceof Error) return [`Studio could not read ${track.from.name}'s sound: ${probe.message}`];
      return probe?.duration == null ? [`Studio could not read the length of ${track.from.name}'s sound`] : [];
    }),
  ];
  if (errors.length > 0) return { ok: false, errors };
  const first = known(clips[0]?.clip.path);
  const [width, height] = exportSize(paramValue(node.params, 'size', exportSizes(first)), first);
  const mix: Mix = {
    clips: sound,
    tracks: tracks.flatMap((track) => {
      const duration = known(track.path)?.duration;
      if (track.mute || track.path === undefined || duration == null) return [];
      const { path, start, fadeIn, fadeOut } = track;
      const song = isSong(track.from);
      return [{ path, start, ...clipSpan(track, duration), db: trackLevel(track, song, caps), fadeIn, fadeOut, duck: song }];
    }),
    duckDb: duckDepth(caps),
  };
  return {
    ok: true,
    request: {
      kind: 'export',
      params: {
        clips: clips.map(({ clip }) => {
          const duration = known(clip.path)?.duration ?? 0;
          return { path: clip.path ?? '', ...clipSpan(clip, duration), duration };
        }),
        width,
        height,
      },
      ...(mix.tracks.length > 0 || sound.mute || sound.db !== 0 ? { mix } : {}),
    },
  };
}
