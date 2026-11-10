import { node, okGeneration } from '@spark-flow/core/fixtures';
import { describe, expect, it } from 'vitest';
import { shownGeneration } from './history';

const ok1 = okGeneration('g1', [{ type: 'image', path: 'scouts/1.png' }]);
const ok2 = okGeneration('g2', [{ type: 'image', path: 'scouts/2.png' }]);
const failed = { ...okGeneration('g3', []), status: 'error' as const, error: 'out of memory' };

describe('shownGeneration', () => {
  it('shows the stepped-to generation, else the chosen output, else the newest run even when it failed', () => {
    const image = node('i', 'image', { generations: [ok1, ok2, failed] });
    expect(shownGeneration(image, undefined)?.id).toBe('g3');
    expect(shownGeneration({ ...image, selected: 'g1' }, undefined)?.id).toBe('g1');
    expect(shownGeneration({ ...image, selected: 'g1' }, 'g3')?.id).toBe('g3');
    expect(shownGeneration({ ...image, selected: 'gone' }, 'gone')?.id).toBe('g3');
    expect(shownGeneration(node('e', 'image'), undefined)).toBeUndefined();
  });
});
