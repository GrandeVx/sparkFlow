import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keepViewport, viewportOf } from './viewport';

const stored = { x: 0, y: 0, zoom: 1 };

beforeEach(() => {
  const items = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('the view of a flow, kept in this browser', () => {
  it('opens where it was left, per flow, else where the flow file says', () => {
    keepViewport('A', { x: 120, y: -40, zoom: 0.5 });
    expect(viewportOf('A', stored)).toEqual({ x: 120, y: -40, zoom: 0.5 });
    expect(viewportOf('B', { x: 7, y: 8, zoom: 2 })).toEqual({ x: 7, y: 8, zoom: 2 });
  });

  it('ignores a kept view it cannot read', () => {
    localStorage.setItem('spark-flow:viewport:A', '{"x":1,"y":2,"zoom":0}');
    expect(viewportOf('A', stored)).toEqual(stored);
    localStorage.setItem('spark-flow:viewport:A', 'not json');
    expect(viewportOf('A', stored)).toEqual(stored);
  });
});
