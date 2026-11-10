import { describe, expect, it } from 'vitest';
import { peaks } from './peaks';

describe('peaks', () => {
  it('takes the loudest sample of each slice, either sign, scaled to the loudest', () => {
    expect(peaks([0.1, -0.5, 0.25, 0.2, 0, 0], 3)).toEqual([1, 0.5, 0]);
  });

  it('copes with more bars than samples, silence and nothing', () => {
    expect(peaks([0.5, 1], 4)).toEqual([0.5, 0.5, 1, 1]);
    expect(peaks([0, 0], 2)).toEqual([0, 0]);
    expect(peaks([], 8)).toEqual([]);
  });
});
