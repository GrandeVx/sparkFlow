import { afterEach, describe, expect, it, vi } from 'vitest';
import { newId } from './ids';

afterEach(() => vi.unstubAllGlobals());

describe('newId', () => {
  it('makes a version 4 UUID without crypto.randomUUID, as on plain http', () => {
    vi.stubGlobal('crypto', { getRandomValues: (array: Uint8Array) => array.fill(0xff) });
    expect(newId()).toBe('ffffffff-ffff-4fff-bfff-ffffffffffff');
    vi.stubGlobal('crypto', { getRandomValues: (array: Uint8Array) => array.fill(0) });
    expect(newId()).toBe('00000000-0000-4000-8000-000000000000');
  });
});
