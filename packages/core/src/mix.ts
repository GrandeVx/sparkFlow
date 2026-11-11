import { z } from 'zod';
import { assetPathSchema } from './assets';

// The levels a track or the clips' own sound can be set to, in dB. Hard-coded: the mix is our own.
export const levelRange = { min: -30, max: 6 };

const seconds = z.number().min(0);
const level = z.number().min(levelRange.min).max(levelRange.max);

// The sound of a Composition's export, made again by our server once Studio's export is done (apps/server
// runner/mix.ts): the clips' own sound at `clips.db`, or none when muted, and each track laid from `start` seconds on
// the timeline, its part from `in` to `out` seconds, at `db`, faded in and out over `fadeIn` and `fadeOut` seconds.
export const mixSchema = z.object({
  clips: z.object({ db: level, mute: z.boolean() }),
  tracks: z.array(z.object({ path: assetPathSchema, start: seconds, in: seconds, out: seconds, db: level, fadeIn: seconds, fadeOut: seconds })),
});
export type Mix = z.infer<typeof mixSchema>;

// The highest peak the mix lets through (-1 dBFS): the AAC encoder can overshoot a little what the limiter lets by.
const ceiling = 0.89;
const format = 'aformat=sample_rates=48000:channel_layouts=stereo';
// To the thousandth, never in exponent form.
const n = (value: number) => String(Number(value.toFixed(3)));

// ffmpeg's arguments (argv, no shell) to remake the sound of the export at `files.video` as `mix` says, into
// `files.output`: the picture copied, the sound in AAC, exactly `video.duration` seconds long (the export's), with a
// limiter on the sum. `files.tracks`: a local copy of each of the mix's tracks, in order. `video.sound`: whether the
// export has a sound stream (Studio's always has).
export function mixArgs(mix: Mix, files: { video: string; tracks: readonly string[]; output: string }, video: { duration: number; sound: boolean }): string[] {
  const clips = video.sound && !mix.clips.mute ? [`[0:a]${format},volume=${n(mix.clips.db)}dB[a0]`] : [];
  const tracks = mix.tracks.map((track, i) => {
    const length = Math.max(track.out - track.in, 0);
    const fadeIn = Math.min(track.fadeIn, length);
    const fadeOut = Math.min(track.fadeOut, length - fadeIn);
    return [
      `[${i + 1}:a]atrim=start=${n(track.in)}:end=${n(track.out)}`,
      'asetpts=PTS-STARTPTS',
      format,
      `volume=${n(track.db)}dB`,
      ...(fadeIn > 0 ? [`afade=t=in:d=${n(fadeIn)}`] : []),
      ...(fadeOut > 0 ? [`afade=t=out:st=${n(length - fadeOut)}:d=${n(fadeOut)}`] : []),
      `adelay=delays=${Math.round(track.start * 1000)}:all=1[a${i + 1}]`,
    ].join(',');
  });
  const labels = [...(clips.length > 0 ? ['[a0]'] : []), ...tracks.map((_, i) => `[a${i + 1}]`)];
  const sum =
    labels.length === 0
      ? `anullsrc=r=48000:cl=stereo,`
      : labels.length === 1
        ? labels.join('')
        : `${labels.join('')}amix=inputs=${labels.length}:duration=longest:normalize=0,`;
  // Padded with silence, then cut: as long as the picture whether the tracks end sooner or later.
  const out = `${sum}alimiter=limit=${ceiling}:level=0:latency=1,apad,atrim=end=${n(video.duration)}[out]`;
  return [
    'ffmpeg', '-hide_banner', '-nostdin', '-v', 'error', '-y',
    '-i', files.video,
    ...files.tracks.flatMap((file) => ['-i', file]),
    '-filter_complex', [...clips, ...tracks, out].join(';'),
    '-map', '0:v:0', '-map', '[out]',
    '-c:v', 'copy', '-c:a', 'aac', '-b:a', '256k', '-ar', '48000',
    '-t', n(video.duration), '-movflags', '+faststart',
    files.output,
  ];
}
