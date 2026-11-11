import { describe, expect, it } from 'vitest';
import { buildRequest } from './adapters';
import { caps, edge, flow, node, pictureNode } from './fixtures';
import { lookProblems, lookRecipes, lorasParam, strengthLimits, type Look } from './looks';
import { flowSchema } from './flow';
import { inputsHash } from './stale';
import { studioLorasSchema } from './studio';

const pic = (path: string) => [{ type: 'image' as const, path }];
const video = (looks: Look[]) => node('v', 'video', { prompt: 'a fox', params: { seed: 7 }, looks });
const recipe = (id: string) => lookRecipes(caps).find((one) => one.id === id);
const plain = { first: false, last: false, references: 0 };

describe('looks', () => {
  it('offers only installed clip looks for a normal generation', () => {
    expect(lookRecipes(caps).map((one) => one.id)).toEqual([
      'vh5tape-vhs', 'orbit-360', 'transformation', 'anime-slider', 'realism-people', 'combat-base-v2',
    ]);
  });

  it('reads recipes tolerantly, dropping one it cannot read', () => {
    const read = studioLorasSchema.parse([{ id: 'x', name: 'X', target: null, range: 'odd' }, { name: 'no id' }]);
    expect(read).toEqual([expect.objectContaining({ id: 'x', range: null, styles: {}, same_first_last: false })]);
  });

  it("keeps Studio's strength rules: not 0, up to 2, below 0 only for a slider", () => {
    const vhs = recipe('vh5tape-vhs');
    const slider = recipe('anime-slider');
    expect(vhs && strengthLimits(vhs)).toEqual([0, 2]);
    expect(slider && strengthLimits(slider)).toEqual([-5, 5]);
    expect(lookProblems([{ id: 'vh5tape-vhs', strength: 0 }], caps, plain)).toEqual(["VH5 Tape (VHS)'s strength is from 0 to 2, and not 0"]);
    expect(lookProblems([{ id: 'vh5tape-vhs', strength: -0.5 }], caps, plain)).toHaveLength(1);
    expect(lookProblems([{ id: 'anime-slider', strength: -3 }], caps, plain)).toEqual([]);
    expect(lookProblems([{ id: 'turnaround', strength: 1 }], caps, plain)).toEqual(['turnaround is not a look Studio offers now']);
  });

  it('needs a first and a last frame and no references for a first-and-last look; one that ends where it starts, a first', () => {
    const orbit = [{ id: 'orbit-360', strength: 1 }];
    expect(lookProblems(orbit, caps, { first: false, last: false, references: 0 })).toEqual([
      '360° Orbit needs a first frame (it ends on the same picture) and no references',
    ]);
    expect(lookProblems(orbit, caps, { first: true, last: false, references: 0 })).toEqual([]);
    expect(lookProblems([{ id: 'transformation', strength: 1 }], caps, { first: true, last: false, references: 0 })).toHaveLength(1);
    expect(lookProblems([{ id: 'transformation', strength: 1 }], caps, { first: true, last: true, references: 1 })).toEqual([
      'Transformation needs a first and a last frame and no references',
    ]);
    expect(lookProblems(orbit, caps, { first: true, last: true, references: 0 })).toEqual([]);
  });

  it("says once that Studio's looks could not be read, and refuses only for that", () => {
    const unread = { ...caps, loras: undefined };
    expect(lookProblems([{ id: 'vh5tape-vhs', strength: 1 }, { id: 'orbit-360', strength: 1 }], unread, plain)).toEqual(["Could not read Studio's looks"]);
    expect(lookProblems([], unread, plain)).toEqual([]);
    expect(buildRequest(video([{ id: 'vh5tape-vhs', strength: 1 }]), {}, unread)).toEqual({ ok: false, errors: ["Could not read Studio's looks"] });
  });

  it('refuses the same look twice, in the rules and in a stored flow', () => {
    const twice = [{ id: 'vh5tape-vhs', strength: 1 }, { id: 'vh5tape-vhs', strength: 0.8 }];
    expect(lookProblems(twice, caps, plain)).toEqual(['VH5 Tape (VHS) is added twice']);
    expect(flowSchema.safeParse(flow([node('v', 'video', { looks: twice })])).success).toBe(false);
    expect(flowSchema.safeParse(flow([node('v', 'video', { looks: twice.slice(0, 1) })])).success).toBe(true);
  });

  it('takes at most 4', () => {
    const five = ['vh5tape-vhs', 'anime-slider', 'realism-people', 'combat-base-v2', 'transformation'].map((id) => ({ id, strength: 1 }));
    expect(lookProblems(five, caps, { first: true, last: true, references: 0 })).toEqual(['At most 4 looks on one clip']);
  });

  it('sends them as loras, with a style only when the recipe has it', () => {
    const looks = [
      { id: 'vh5tape-vhs', strength: 0.8, style: 'Light wear' },
      { id: 'realism-people', strength: 1, style: 'gone' },
    ];
    expect(lorasParam(looks, caps)).toEqual([{ id: 'vh5tape-vhs', strength: 0.8, style: 'Light wear' }, { id: 'realism-people', strength: 1 }]);
    const built = buildRequest(video(looks), {}, caps);
    expect(built.ok && built.request.params['loras']).toEqual(lorasParam(looks, caps));
    // app/server.py build(): `last_same` makes the first frame the last too.
    const orbit = buildRequest(video([{ id: 'orbit-360', strength: 1 }]), { first: pic('a.png') }, caps);
    expect(orbit.ok && orbit.request.params).toMatchObject({ image: 'a.png', last_same: true, loras: [{ id: 'orbit-360', strength: 1 }] });
    const both = buildRequest(video([{ id: 'orbit-360', strength: 1 }]), { first: pic('a.png'), last: pic('b.png') }, caps);
    expect(both.ok && both.request.params).toMatchObject({ image: 'a.png', last_image: 'b.png' });
    expect(both.ok && 'last_same' in both.request.params).toBe(false);
    const morph = buildRequest(video([{ id: 'transformation', strength: 1 }]), { first: pic('a.png') }, caps);
    expect(morph).toEqual({ ok: false, errors: ['Transformation needs a first and a last frame and no references'] });
    const none = buildRequest(video([]), {}, caps);
    expect(none.ok && 'loras' in none.request.params).toBe(false);
  });

  it('makes an output out of date when its looks change, and leaves nodes without looks as they were', () => {
    const one = (looks?: Look[]) => flow([pictureNode('p'), node('v', 'video', { prompt: 'a fox', ...(looks ? { looks } : {}) })], [edge('p', 'v', 'first')]);
    expect(inputsHash(one(), 'v')).toBe(inputsHash(one([]), 'v'));
    expect(inputsHash(one([{ id: 'vh5tape-vhs', strength: 1 }]), 'v')).not.toBe(inputsHash(one(), 'v'));
    expect(inputsHash(one([{ id: 'vh5tape-vhs', strength: 1 }]), 'v')).not.toBe(inputsHash(one([{ id: 'vh5tape-vhs', strength: 0.8 }]), 'v'));
  });
});
