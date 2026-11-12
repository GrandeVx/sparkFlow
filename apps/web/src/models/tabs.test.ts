import type { ModelGroup } from '@spark-flow/core';
import { describe, expect, it } from 'vitest';
import { initials, tabCounts } from './tabs';

const group = (id: ModelGroup['id'], count: number): ModelGroup => ({
  id,
  label: id,
  models: Array.from({ length: count }, (_, i) => ({ id: `${id}${i}`, label: `${id} ${i}`, status: 'installed' })),
});

describe('tabCounts', () => {
  it('adds speech, music and sound effects up under Audio, and the LTX cards to Video', () => {
    const groups = [group('video', 2), group('speech', 1), group('music', 2), group('sfx', 2), group('llm', 1)];
    expect(tabCounts(groups, { video: 3 })).toEqual({ video: 5, image: 0, audio: 5, upscale: 0, llm: 1, other: 0 });
  });
});

describe('initials', () => {
  it('takes two words\' first letters, or a single word\'s first two', () => {
    expect(initials('H3 Upscaler')).toBe('HU');
    expect(initials('Foley')).toBe('Fo');
    expect(initials('Speech check (Whisper)')).toBe('SC');
  });
});
