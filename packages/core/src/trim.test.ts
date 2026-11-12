import { describe, expect, it } from 'vitest';
import { ownMediaName } from './assets';
import { canConnect } from './connections';
import { edge, flow, node, okGeneration } from './fixtures';
import { outputTypes, resolveInputs } from './inputs';
import { inputsHash, isStale } from './stale';
import { buildTrimRequest, trimArgs, trimRange, trimSpan, trimSpanOf, withTrimSpan } from './trim';

const clip = (id: string, path: string) => node(id, 'video', { generations: [okGeneration(`g-${id}`, [{ type: 'video', path }])] });
const take = (id: string, path: string) => node(id, 'tts', { generations: [okGeneration(`g-${id}`, [{ type: 'audio', path }])] });
const trim = (params: Record<string, string | number> = {}) => node('t', 'trim', { params });

describe('trim', () => {
  it('cuts a clip again in H.264 with AAC, and a sound as PCM, reading files only', () => {
    expect(trimArgs('/m/a.mp4', 'video', { start: 15, end: 23 }, '/m/trim-x.mp4')).toEqual([
      'ffmpeg', '-hide_banner', '-nostdin', '-v', 'error', '-y',
      '-ss', '15', '-t', '8', '-protocol_whitelist', 'file', '-i', '/m/a.mp4',
      '-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart',
      '/m/trim-x.mp4',
    ]);
    // The first seconds: no seek.
    expect(trimArgs('/m/v.wav', 'audio', { start: 0, end: 2.5 }, '/m/trim-y.wav')).toEqual([
      'ffmpeg', '-hide_banner', '-nostdin', '-v', 'error', '-y',
      '-t', '2.5', '-protocol_whitelist', 'file', '-i', '/m/v.wav', '-map', '0:a:0', '-c:a', 'pcm_s16le', '/m/trim-y.wav',
    ]);
    // The last seconds of a clip 30.2 s long.
    expect(trimArgs('/m/a.mp4', 'video', { start: 7.2, end: 30.2 }, '/m/o.mp4').slice(6, 10)).toEqual(['-ss', '7.2', '-t', '23']);
  });

  it('reads the whole clip by default, clamps times past the end, and refuses cuts under 0.1 s', () => {
    expect(trimSpan({})).toEqual({ from: 'start', to: 'end' });
    expect(trimSpan({ from: 15, to: 23 })).toEqual({ from: 15, to: 23 });
    expect(trimSpan({ from: 'middle' })).toEqual(new Error('from is "start" or a time from 0 s'));
    expect(trimSpan({ to: -1 })).toEqual(new Error('to is "end" or a time from 0 s'));
    expect(trimSpan({ from: 5, to: 5.05 })).toEqual(new Error('The cut from 5 s to 5.05 s is shorter than 0.1 s'));
    expect(trimSpan({ from: 5, to: 4 })).toBeInstanceOf(Error);
    expect(trimRange({ from: 'start', to: 'end' }, 5.17)).toEqual({ start: 0, end: 5.17 });
    expect(trimRange({ from: 15, to: 23 }, 20)).toEqual({ start: 15, end: 20 });
    expect(trimRange({ from: 2, to: 'end' }, 2.05)).toEqual(new Error('The input is 2.05 s long; a cut from 2 s to 2.05 s is shorter than 0.1 s'));
    expect(trimRange({ from: 30, to: 'end' }, 20)).toBeInstanceOf(Error);
  });

  it('cuts the last N seconds of the input as long as it is when cut, stored as `last` in place of from and to', () => {
    expect(trimSpan({ last: 23, from: 2, to: 4 })).toEqual({ from: { last: 23 }, to: 'end' });
    expect(trimSpan({ last: 0.05 })).toEqual(new Error('last is a length from 0.1 s'));
    expect(trimSpan({ last: 'all' })).toBeInstanceOf(Error);
    expect(trimRange({ from: { last: 23 }, to: 'end' }, 30.04)).toEqual({ start: 30.04 - 23, end: 30.04 });
    // A clip regenerated longer: still its last 23 s. One shorter than 23 s: all of it.
    expect(trimRange({ from: { last: 23 }, to: 'end' }, 41)).toEqual({ start: 18, end: 41 });
    expect(trimRange({ from: { last: 23 }, to: 'end' }, 5.17)).toEqual({ start: 0, end: 5.17 });
    expect(withTrimSpan({ media: 'video', from: 2, to: 4 }, { from: { last: 23 }, to: 'end' })).toEqual({ media: 'video', last: 23 });
    expect(withTrimSpan({ media: 'video', last: 23 }, { from: 1.5, to: 'end' })).toEqual({ media: 'video', from: 1.5, to: 'end' });
    const video = { video: [{ type: 'video' as const, path: 'renders/a.mp4' }] };
    expect(buildTrimRequest(trim({ last: 23 }), video)).toMatchObject({ ok: true, request: { params: { from: { last: 23 }, to: 'end' } } });
  });

  it('turns slider times into a span: the start and the end by name, else hundredths', () => {
    expect(trimSpanOf(0, 30.04, 30.04)).toEqual({ from: 'start', to: 'end' });
    expect(trimSpanOf(7.0449, 30.04, 30.04)).toEqual({ from: 7.04, to: 'end' });
    expect(trimSpanOf(15, 23.456, 30.04)).toEqual({ from: 15, to: 23.46 });
    expect(trimSpanOf(0, 5, undefined)).toEqual({ from: 'start', to: 5 });
  });

  it('asks for the connected clip or sound and the times, and refuses neither or both', () => {
    const video = { video: [{ type: 'video' as const, path: 'renders/a.mp4' }] };
    const audio = { audio: [{ type: 'audio' as const, path: '@media/trim-ab.wav' }] };
    expect(buildTrimRequest(trim(), video)).toEqual({ ok: true, request: { kind: 'trim', target: 'trim', params: { media: 'video', path: 'renders/a.mp4', from: 'start', to: 'end' } } });
    expect(buildTrimRequest(trim({ from: 15, to: 23 }), audio)).toMatchObject({ ok: true, request: { params: { media: 'audio', path: '@media/trim-ab.wav', from: 15, to: 23 } } });
    expect(buildTrimRequest(trim(), {})).toEqual({ ok: false, errors: ['Connect a video or a sound to trim'] });
    expect(buildTrimRequest(trim(), { ...video, ...audio })).toEqual({ ok: false, errors: ['Trim takes a video or a sound, not both'] });
    expect(buildTrimRequest(trim({ from: 4, to: 2 }), video)).toMatchObject({ ok: false, errors: ['The cut from 4 s to 2 s is shorter than 0.1 s'] });
  });

  it('names its own cut sounds trim-<random>.wav, and its cut clips as any clip of ours', () => {
    expect(ownMediaName('@media/trim-0a1b2c.wav')).toBe('trim-0a1b2c.wav');
    expect(ownMediaName('@media/trim-0a1b2c.mp4')).toBe('trim-0a1b2c.mp4');
    expect(ownMediaName('@media/mix-0a1b2c.wav')).toBeNull();
    expect(ownMediaName('@media/trim-a.b.wav')).toBeNull();
  });

  it('gives what it cuts: either while unconnected, then the type of its input', () => {
    expect(outputTypes(trim())).toEqual(['video', 'audio']);
    expect(outputTypes(trim({ media: 'audio' }))).toEqual(['audio']);
    const f = flow([clip('v', 'renders/a.mp4'), take('s', 'voice/a.wav'), trim({ media: 'video' }), node('u', 'upscale'), node('m', 'composition'), node('x', 'tts')], [edge('v', 't', 'video'), edge('t', 'u', 'video')]);
    expect(resolveInputs(f, 't').inputs).toEqual({ video: [{ type: 'video', path: 'renders/a.mp4' }], audio: [] });
    expect(canConnect(f, edge('t', 'm', 'clips'))).toEqual({ ok: true });
    expect(canConnect(f, edge('t', 'x', 'voice'))).toMatchObject({ ok: false, reason: 'voice takes audio, t gives video' });
    // One input at a time; another type only while it feeds nothing.
    expect(canConnect(f, edge('s', 't', 'audio'))).toEqual({ ok: false, reason: 't trims one video or one sound: disconnect its video first' });
    const fed = { ...f, edges: [edge('t', 'u', 'video')] };
    expect(canConnect(fed, edge('s', 't', 'audio'))).toEqual({ ok: false, reason: 't gives video to the nodes it feeds: disconnect them first' });
    expect(canConnect({ ...f, edges: [] }, edge('s', 't', 'audio'))).toEqual({ ok: true });
  });

  it('is out of date once its input or its times change', () => {
    const made = (hash: string) => ({ ...trim({ media: 'video', from: 1, to: 3 }), generations: [{ ...okGeneration('g-t', [{ type: 'video', path: '@media/trim-a.mp4' }]), inputsHash: hash }] });
    const base = flow([clip('v', 'renders/a.mp4'), made('')], [edge('v', 't', 'video')]);
    const now = flow([clip('v', 'renders/a.mp4'), made(inputsHash(base, 't'))], [edge('v', 't', 'video')]);
    expect(isStale(now, 't')).toBe(false);
    const moved = { ...now, nodes: now.nodes.map((one) => (one.id === 't' ? { ...one, params: { ...one.params, to: 4 } } : one)) };
    expect(isStale(moved, 't')).toBe(true);
    const other = { ...now, nodes: now.nodes.map((one) => (one.id === 'v' ? clip('v', 'renders/b.mp4') : one)) };
    expect(isStale(other, 't')).toBe(true);
  });

  it('in "last N s" mode, is out of date once N changes or the clip is made again', () => {
    const lastOf = (n: number, hash = '') => ({ ...trim({ media: 'video', last: n }), generations: [{ ...okGeneration('g-t', [{ type: 'video', path: '@media/trim-a.mp4' }]), inputsHash: hash }] });
    const base = flow([clip('v', 'renders/a.mp4'), lastOf(23)], [edge('v', 't', 'video')]);
    const now = flow([clip('v', 'renders/a.mp4'), lastOf(23, inputsHash(base, 't'))], [edge('v', 't', 'video')]);
    expect(isStale(now, 't')).toBe(false);
    const longer = { ...now, nodes: now.nodes.map((one) => (one.id === 't' ? { ...one, params: { media: 'video', last: 20 } } : one)) };
    expect(isStale(longer, 't')).toBe(true);
    const regenerated = { ...now, nodes: now.nodes.map((one) => (one.id === 'v' ? { ...one, generations: [...one.generations, okGeneration('g-v2', [{ type: 'video', path: 'renders/c.mp4' }])] } : one)) };
    expect(isStale(regenerated, 't')).toBe(true);
    // Fixed times are another cut, even where they land on the same seconds today.
    const fixed = { ...now, nodes: now.nodes.map((one) => (one.id === 't' ? { ...one, params: { media: 'video', from: 7, to: 'end' } } : one)) };
    expect(isStale(fixed, 't')).toBe(true);
  });
});
