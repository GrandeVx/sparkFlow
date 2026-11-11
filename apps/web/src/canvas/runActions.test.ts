import { describe, expect, it } from 'vitest';
import { runActions } from './runActions';

describe('node menu run actions', () => {
  const idle = { busy: false, chainRunning: false, hasGeneration: true };

  it('offers a Character, Place, Text or Upload node only "Run from here"', () => {
    for (const type of ['character', 'place', 'text', 'upload'] as const) expect(runActions(type, idle)).toEqual({ runFrom: true });
  });

  it('offers a generating node Run, Run from here and Delete generation, disabled while it is busy', () => {
    expect(runActions('video', idle)).toEqual({ run: true, runFrom: true, deleteGeneration: true });
    expect(runActions('video', { ...idle, busy: true })).toEqual({ run: false, runFrom: false, deleteGeneration: false });
    expect(runActions('image', { ...idle, chainRunning: true, hasGeneration: false })).toEqual({ run: true, runFrom: false, deleteGeneration: false });
  });
});
