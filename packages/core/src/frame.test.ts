import { describe, expect, it } from 'vitest';
import { ownMediaName } from './assets';
import { canConnect } from './connections';
import { edge, flow, node, okGeneration } from './fixtures';
import { buildFrameRequest, frameArgs, frameAtTime } from './frame';
import { resolveInputs } from './inputs';
import { inputsHash, isStale } from './stale';

const clip = (id: string, path: string) => node(id, 'video', { generations: [okGeneration(`g-${id}`, [{ type: 'video', path }])] });
const frame = (at?: string | number) => node('f', 'frame', at === undefined ? {} : { params: { at } });

describe('frame', () => {
  it('builds ffmpeg arguments for the first frame, a time and the last decodable frame, reading files only', () => {
    expect(frameArgs('/m/a.mp4', 'first', '/m/frame-x.png')).toEqual([
      'ffmpeg', '-hide_banner', '-nostdin', '-v', 'error', '-y',
      '-protocol_whitelist', 'file', '-i', '/m/a.mp4', '-map', '0:v:0', '-frames:v', '1', '-update', '1', '/m/frame-x.png',
    ]);
    expect(frameArgs('/m/a.mp4', 2.35, '/m/f.png').slice(6, 10)).toEqual(['-ss', '2.35', '-protocol_whitelist', 'file']);
    const last = frameArgs('/m/a.mp4', 'last', '/m/f.png');
    expect(last.slice(6, 8)).toEqual(['-sseof', '-1']);
    expect(last).not.toContain('-frames:v');
    expect(last.slice(-3)).toEqual(['-update', '1', '/m/f.png']);
  });

  it('asks for the clip and the time, the first frame by default, and refuses no clip or a bad time', () => {
    const inputs = { video: [{ type: 'video' as const, path: 'renders/a.mp4' }] };
    expect(buildFrameRequest(frame(), inputs)).toEqual({ ok: true, request: { kind: 'frame', target: 'frame', params: { video: 'renders/a.mp4', at: 'first' } } });
    expect(buildFrameRequest(frame(1.5), inputs)).toMatchObject({ ok: true, request: { params: { at: 1.5 } } });
    expect(buildFrameRequest(frame('last'), {})).toEqual({ ok: false, errors: ['Connect a video to take a frame from'] });
    expect(buildFrameRequest(frame(-1), inputs)).toEqual({ ok: false, errors: ['at is "first", "last" or a time from 0 s'] });
    expect(buildFrameRequest(frame('middle'), inputs)).toMatchObject({ ok: false });
  });

  it('turns a player time into `at`: first at the start, last at the end, else hundredths', () => {
    expect(frameAtTime(0, 5.2)).toBe('first');
    expect(frameAtTime(2.3456, 5.2)).toBe(2.35);
    expect(frameAtTime(5.195, 5.198656)).toBe('last');
    expect(frameAtTime(9, undefined)).toBe(9);
  });

  it('names its own stills frame-<random>.png and nothing else as a picture of ours', () => {
    expect(ownMediaName('@media/frame-0a1b2c.png')).toBe('frame-0a1b2c.png');
    expect(ownMediaName('@media/mix-0a1b2c.png')).toBeNull();
    expect(ownMediaName('@media/frame-a.b.png')).toBeNull();
    expect(ownMediaName('@media/frame-a.jpg')).toBeNull();
    expect(ownMediaName('@media/ltx-0a1b.mp4')).toBe('ltx-0a1b.mp4');
  });

  it('takes a video and feeds an image port; says why without an upstream generation', () => {
    const f = flow([clip('v', 'renders/a.mp4'), frame(), node('i', 'image'), node('u', 'video')], [edge('v', 'f', 'video')]);
    expect(canConnect(f, edge('f', 'i', 'images'))).toEqual({ ok: true });
    expect(canConnect(f, edge('f', 'u', 'first'))).toEqual({ ok: true });
    expect(canConnect(f, edge('i', 'f', 'video'))).toMatchObject({ ok: false });
    const none = flow([node('v', 'video'), frame()], [edge('v', 'f', 'video')]);
    expect(resolveInputs(none, 'f').problems).toEqual([{ port: 'video', node: 'v', reason: 'v has no generation yet' }]);
  });

  it('is out of date when its time or the clip it was taken from changes', () => {
    const at = (value: number | string, path = 'renders/a.mp4') => flow([clip('v', path), frame(value)], [edge('v', 'f', 'video')]);
    const made = inputsHash(at(1), 'f');
    const ran = (f: ReturnType<typeof flow>) => ({
      ...f,
      nodes: f.nodes.map((one) => (one.id === 'f' ? { ...one, generations: [{ ...okGeneration('g-f', [{ type: 'image', path: 'uploads/a.png' }]), inputsHash: made }] } : one)),
    });
    expect(isStale(ran(at(1)), 'f')).toBe(false);
    expect(isStale(ran(at(2)), 'f')).toBe(true);
    expect(isStale(ran(at('last')), 'f')).toBe(true);
    expect(isStale(ran(at(1, 'renders/b.mp4')), 'f')).toBe(true);
  });
});
