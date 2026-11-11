import { describe, expect, it } from 'vitest';
import { niceCeil, paths, segments } from './chartScale';

const frame = { from: 0, to: 600, min: 0, max: 100, width: 300, height: 100 };

describe('chart maths', () => {
  it('maps time to x and value to y, top is max, and clamps outliers', () => {
    expect(segments([{ t: 0, v: 0 }, { t: 300, v: 50 }, { t: 600, v: 140 }], frame)).toEqual([
      [[0, 100], [150, 50], [300, 0]],
    ]);
  });

  it('breaks the line at a missing reading, sorts by time and drops samples outside the window', () => {
    const samples = [{ t: 600, v: 20 }, { t: -10, v: 5 }, { t: 0, v: 10 }, { t: 300, v: null }, { t: 450, v: 30 }];
    expect(segments(samples, frame)).toEqual([[[0, 90]], [[225, 70], [300, 80]]]);
    expect(paths(samples, frame)).toEqual({
      line: 'M0 90 M225 70 L300 80',
      area: 'M0 100 L0 90 L0 100 Z M225 100 L225 70 L300 80 L300 100 Z',
    });
  });

  it('rounds the top of an axis up to 1, 2 or 5 times a power of ten', () => {
    expect([niceCeil(8.8), niceCeil(13), niceCeil(140), niceCeil(500), niceCeil(0, 10)]).toEqual([10, 20, 200, 500, 10]);
  });
});
