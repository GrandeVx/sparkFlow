import { describe, expect, it } from 'vitest';
import { caps } from './fixtures';
import { clipSize } from './videoParams';

const withSharp = {
  ...caps,
  state: { ...caps.state, presets: { ...caps.state.presets, sharp: { label: 'Sharp', size: [1376, 768] as [number, number], start: [1376, 768] as [number, number] } } },
};

describe('clipSize', () => {
  it('asks a plain clip at a named preset size by that name', () => {
    expect(clipSize(caps, { aspect: '16:9', megapixels: 0.4 }, true)).toEqual({ preset: 'small' });
  });
  it('never asks by the sharp preset, which runs Studio QA gate', () => {
    expect(clipSize(withSharp, { aspect: '16:9', megapixels: 1 }, true)).toEqual({ preset: 'custom', width: 1376, height: 768 });
  });
  it('keeps a custom size when the clip is not plain', () => {
    expect(clipSize(caps, { aspect: '16:9', megapixels: 0.4 }, false)).toEqual({ preset: 'custom', width: 864, height: 480 });
  });
});
