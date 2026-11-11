import { describe, expect, it } from 'vitest';
import { recentChoices } from './useSaveEntry';

describe('recentChoices', () => {
  const takes = Array.from({ length: 20 }, (_, i) => `t${i}.png`);

  it('offers takes then earlier picks, newest first, each once, at most 12', () => {
    expect(recentChoices(['b.png', 'a.png'], ['a.png', 'up.png'], undefined)).toEqual(['b.png', 'a.png', 'up.png']);
    expect(recentChoices(takes, [], undefined)).toHaveLength(12);
  });

  it('always keeps the picture in use, even an old one', () => {
    const shown = recentChoices(takes, [], 't19.png');
    expect(shown).toHaveLength(12);
    expect(shown.at(-1)).toBe('t19.png');
  });
});
