import { describe, expect, it } from 'vitest';
import { dragged, dropIndex, formatTime, keyed, moved, rulerTicks, trimmed } from './clipEdits';

const a = { node: 'a', in: 0, out: null };
const b = { node: 'b', in: 1, out: 3 };
const c = { node: 'c', in: 0, out: null };

describe('composition timeline', () => {
  it('writes times and marks the ruler at round steps', () => {
    expect([formatTime(0), formatTime(2), formatTime(65), formatTime(12.44, true)]).toEqual(['0', '0:02', '1:05', '0:12.4']);
    expect(rulerTicks(10.4)).toEqual([0, 2, 4, 6, 8, 10]);
    expect(rulerTicks(2)).toEqual([0, 1, 2]);
    // Short timelines still mark whole seconds, each read once.
    expect(rulerTicks(3).map((tick) => formatTime(tick))).toEqual(['0', '0:01', '0:02', '0:03']);
    // Rounded before minutes and seconds are split.
    expect([formatTime(59.97, true), formatTime(59.94, true), formatTime(119.99)]).toEqual(['1:00.0', '0:59.9', '1:59']);
  });

  it('moves a clip, and lands a dragged one past the middles it crosses', () => {
    expect(moved([a, b, c], 0, 2).map((one) => one.node)).toEqual(['b', 'c', 'a']);
    expect(moved([a, b, c], 2, -1).map((one) => one.node)).toEqual(['c', 'a', 'b']);
    // Lengths 4, 2, 4: the first clip's middle at 2 goes past the second's (5) once dragged over 3 s.
    expect(dropIndex([4, 2, 4], 0, 2.9)).toBe(0);
    expect(dropIndex([4, 2, 4], 0, 3.1)).toBe(1);
    expect(dropIndex([4, 2, 4], 2, -20)).toBe(0);
  });

  it('trims inside the clip, at least half a second long, and back to its end as no trim', () => {
    expect(trimmed(b, 5, 'in', -3)).toEqual({ ...b, in: 0 });
    expect(trimmed(b, 5, 'in', 5)).toEqual({ ...b, in: 2.5 });
    expect(trimmed(b, 5, 'out', -9)).toEqual({ ...b, out: 1.5 });
    expect(trimmed(b, 5, 'out', 0.333)).toEqual({ ...b, out: 3.33 });
    expect(trimmed(b, 5, 'out', 9)).toEqual({ ...b, out: null });
  });

  it('turns the keys of a focused clip into an edit, and leaves other keys alone', () => {
    const lengths = new Map([['a', 5], ['b', 5], ['c', undefined]]);
    const durationOf = (edit: { node: string }) => lengths.get(edit.node);
    const key = (name: string, altKey = false, shiftKey = false) => ({ key: name, altKey, shiftKey });
    expect(keyed([a, b, c], 0, key('ArrowRight'), durationOf)?.map((one) => one.node)).toEqual(['b', 'a', 'c']);
    expect(keyed([a, b, c], 1, key('ArrowLeft', true), durationOf)?.[1]).toEqual({ ...b, out: 2.9 });
    expect(keyed([a, b, c], 1, key('ArrowRight', true, true), durationOf)?.[1]).toEqual({ ...b, in: 1.1 });
    // A clip whose length is not known yet is not trimmed.
    expect(keyed([a, b, c], 2, key('ArrowLeft', true), durationOf)?.[2]).toEqual(c);
    expect(keyed([a, b, c], 0, key('Delete'), durationOf)).toBeNull();
  });

  it('turns a drag into a move or a trim of the timeline it started from', () => {
    const durationOf = () => 5;
    // Lengths 5, 2 and 5: a's middle (2.5) goes past b's (6) once dragged 3.6 s.
    expect(dragged([a, b, c], 0, 'move', 3.6, durationOf).map((one) => one.node)).toEqual(['b', 'a', 'c']);
    expect(dragged([a, b, c], 0, 'out', -1.25, durationOf)[0]).toEqual({ ...a, out: 3.75 });
    expect(dragged([a, b, c], 1, 'in', -2, durationOf)[1]).toEqual({ ...b, in: 0 });
  });
});
