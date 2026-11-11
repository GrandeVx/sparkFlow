import { describe, expect, it } from 'vitest';
import { mixArgs, type Mix } from './mix';

const files = { video: '/tmp/m/export.mp4', tracks: ['/tmp/m/track-1.wav', '/tmp/m/track-2.wav'], output: '/tmp/m/out.mp4' };
const voice = { path: 'voice/a.wav', start: 2.5, in: 0.25, out: 3, db: 3, fadeIn: 0, fadeOut: 0.5, duck: false };
const song = { path: 'music/b.wav', start: 0, in: 0, out: 30, db: -12, fadeIn: 1, fadeOut: 2, duck: true };
const mix: Mix = { clips: { db: -6, mute: false }, tracks: [voice, { ...song, duck: false }], duckDb: 12 };
const graph = (args: string[]) => args[args.indexOf('-filter_complex') + 1];
const format = 'aformat=sample_rates=48000:channel_layouts=stereo';
const finish = 'alimiter=limit=0.79:level=0:latency=1,asoftclip=type=hard:threshold=0.89,apad';

describe('mixArgs', () => {
  it("places, trims, levels and fades each track, mixes them with the clips' sound, limits the sum and keeps the video's length", () => {
    const args = mixArgs(mix, files, { duration: 8.25, sound: true });
    expect(args.slice(0, 15)).toEqual([
      'ffmpeg', '-hide_banner', '-nostdin', '-v', 'error', '-y',
      '-protocol_whitelist', 'file', '-i', files.video,
      '-protocol_whitelist', 'file', '-i', files.tracks[0],
      '-protocol_whitelist',
    ]);
    expect(graph(args)?.split(';')).toEqual([
      `[0:a]${format},volume=-6dB[a0]`,
      `[1:a]atrim=start=0.25:end=3,asetpts=PTS-STARTPTS,${format},volume=3dB,afade=t=out:st=2.25:d=0.5,adelay=delays=2500:all=1[a1]`,
      `[2:a]atrim=start=0:end=30,asetpts=PTS-STARTPTS,${format},volume=-12dB,afade=t=in:d=1,afade=t=out:st=28:d=2,adelay=delays=0:all=1[a2]`,
      `[a0][a1][a2]amix=inputs=3:duration=longest:normalize=0,${finish},atrim=end=8.25[out]`,
    ]);
    expect(args.slice(-17)).toEqual(['-map', '0:v:0', '-map', '[out]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '256k', '-ar', '48000', '-t', '8.25', '-movflags', '+faststart', files.output]);
  });

  it('ducks the songs by up to duckDb under the speech band of the other sounds', () => {
    const ducked = { ...mix, tracks: [voice, song] };
    expect(graph(mixArgs(ducked, files, { duration: 8.25, sound: true }))?.split(';').slice(3)).toEqual([
      '[a0][a1]amix=inputs=2:duration=longest:normalize=0,asplit=2[dry][keyed]',
      '[keyed]highpass=f=200,lowpass=f=3500,apad=whole_dur=8.25[key]',
      '[a2]asplit=2[s1][s2]',
      '[s1][key]sidechaincompress=threshold=0.02:ratio=20:attack=15:release=400:makeup=1[sc]',
      '[sc]volume=0.749[sw]',
      '[s2]volume=0.251[sf]',
      '[sw][sf]amix=inputs=2:normalize=0[songs]',
      `[dry][songs]amix=inputs=2:duration=longest:normalize=0,${finish},atrim=end=8.25[out]`,
    ]);
    // A song alone, the clips muted: nothing to duck under.
    const alone = mixArgs({ ...mix, clips: { db: 0, mute: true }, tracks: [song] }, { ...files, tracks: files.tracks.slice(0, 1) }, { duration: 5, sound: true });
    expect(graph(alone)).not.toContain('sidechaincompress');
  });

  it('leaves out muted clip sound, an export without sound, and makes silence when nothing is left', () => {
    const one = { ...mix, clips: { db: 0, mute: true }, tracks: [voice] };
    expect(graph(mixArgs(one, { ...files, tracks: files.tracks.slice(0, 1) }, { duration: 5, sound: true }))?.split(';').at(-1)).toBe(`[a1]${finish},atrim=end=5[out]`);
    expect(graph(mixArgs({ ...mix, tracks: [] }, { ...files, tracks: [] }, { duration: 5, sound: false }))).toBe(`anullsrc=r=48000:cl=stereo,${finish},atrim=end=5[out]`);
  });

  it('keeps fades inside a short track', () => {
    const short = { ...mix, tracks: [{ ...song, in: 0, out: 1.5, fadeIn: 1, fadeOut: 2 }] };
    expect(graph(mixArgs(short, { ...files, tracks: files.tracks.slice(0, 1) }, { duration: 5, sound: true }))).toContain('afade=t=in:d=1,afade=t=out:st=1:d=0.5');
  });
});
