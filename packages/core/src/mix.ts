import { z } from 'zod';
import { assetPathSchema } from './assets';

// The levels a track or the clips' own sound can be set to, in dB. Hard-coded: the mix is our own.
export const levelRange = { min: -30, max: 6 };

const seconds = z.number().min(0);
const level = z.number().min(levelRange.min).max(levelRange.max);

// The sound of a Composition's export, made again by our server once Studio's export is done (apps/server
// runner/mix.ts): the clips' own sound at `clips.db`, or none when muted, and each track laid from `start` seconds on
// the timeline, its part from `in` to `out` seconds, at `db`, faded in and out over `fadeIn` and `fadeOut` seconds. A
// `duck` track (a song) is lowered by up to `duckDb` while the other sounds play. The defaults read mixes recorded
// before ducking.
export const mixSchema = z.object({
  clips: z.object({ db: level, mute: z.boolean() }),
  tracks: z.array(
    z.object({
      path: assetPathSchema,
      start: seconds,
      in: seconds,
      out: seconds,
      db: level,
      fadeIn: seconds,
      fadeOut: seconds,
      duck: z.boolean().default(false),
    }),
  ),
  duckDb: z.number().min(0).max(30).default(12),
});
export type Mix = z.infer<typeof mixSchema>;

// The highest peak the limiter lets through (-2 dBFS), with room for what the AAC encoder adds; past it, a hard clip
// at -1 dBFS catches what the limiter's attack lets by. (asoftclip's soft curves bend the whole signal: a sine at
// -2.5 dBFS came out at -3.9 with tanh; `hard` leaves everything under its threshold alone.)
const ceiling = 0.79;
const safety = 0.89;
const format = 'aformat=sample_rates=48000:channel_layouts=stereo';
// To the thousandth, never in exponent form.
const n = (value: number) => String(Number(value.toFixed(3)));
// Labelled streams summed, ready for the next filter: one as it is.
const summed = (labels: readonly string[]) =>
  labels.length === 1 ? labels.join('') : `${labels.join('')}amix=inputs=${labels.length}:duration=longest:normalize=0,`;

// ffmpeg's arguments (argv, no shell) to remake the sound of the export at `files.video` as `mix` says, into
// `files.output`: the picture copied, the sound in AAC, exactly `video.duration` seconds long (the export's), with a
// limiter on the sum. `files.tracks`: a local copy of each of the mix's tracks, in order. `video.sound`: whether the
// export has a sound stream (Studio's always has). Each input is read as a local file only.
//
// Songs are ducked as Studio ducks a song under a clip (app/music.py mix_filter()): a hard compressor keyed by the
// speech band of the other sounds takes the songs nearly to nothing while they play; the dry songs beside it at
// -duckDb are the floor, so the songs are lowered by duckDb at most. Without other sounds, songs are not ducked.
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
  const songs = mix.tracks.flatMap((track, i) => (track.duck ? [`[a${i + 1}]`] : []));
  const others = [...(clips.length > 0 ? ['[a0]'] : []), ...mix.tracks.flatMap((track, i) => (track.duck ? [] : [`[a${i + 1}]`]))];
  const ducked = songs.length > 0 && others.length > 0;
  const floor = 10 ** (-mix.duckDb / 20);
  const ducking = ducked
    ? [
        `${summed(others)}asplit=2[dry][keyed]`,
        // Padded to the picture's length, so the songs are not cut where the other sounds end.
        `[keyed]highpass=f=200,lowpass=f=3500,apad=whole_dur=${n(video.duration)}[key]`,
        `${summed(songs)}asplit=2[s1][s2]`,
        `[s1][key]sidechaincompress=threshold=0.02:ratio=20:attack=15:release=400:makeup=1[sc]`,
        `[sc]volume=${n(1 - floor)}[sw]`,
        `[s2]volume=${n(floor)}[sf]`,
        `[sw][sf]amix=inputs=2:normalize=0[songs]`,
      ]
    : [];
  const labels = ducked ? ['[dry]', '[songs]'] : [...others, ...songs];
  const sum = labels.length === 0 ? `anullsrc=r=48000:cl=stereo,` : summed(labels);
  // Padded with silence, then cut: as long as the picture whether the tracks end sooner or later.
  const out = `${sum}alimiter=limit=${ceiling}:level=0:latency=1,asoftclip=type=hard:threshold=${safety},apad,atrim=end=${n(video.duration)}[out]`;
  const input = (file: string) => ['-protocol_whitelist', 'file', '-i', file];
  return [
    'ffmpeg', '-hide_banner', '-nostdin', '-v', 'error', '-y',
    ...input(files.video),
    ...files.tracks.flatMap(input),
    '-filter_complex', [...clips, ...tracks, ...ducking, out].join(';'),
    '-map', '0:v:0', '-map', '[out]',
    '-c:v', 'copy', '-c:a', 'aac', '-b:a', '256k', '-ar', '48000',
    '-t', n(video.duration), '-movflags', '+faststart',
    files.output,
  ];
}
