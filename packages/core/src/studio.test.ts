import { describe, expect, it } from 'vitest';
import { studioJobSchema, studioStateSchema } from './studio';

// Trimmed from real Studio 4.4.1 responses.
const runningJob = {
  id: '1110-181405-14fabd',
  kind: 'video',
  status: 'running',
  title: 'Pine branches pass close to the lens',
  outputs: [],
  progress: { stage: 'picture', at: 6, of: 20 },
  error: null,
  created: 1794330845.64,
  started: 1794330845.64,
  finished: null,
  estimate: null,
  engine: 'cuda',
};

describe('studio schemas', () => {
  it('reads a running job and keeps unknown keys', () => {
    const job = studioJobSchema.parse(runningJob);
    expect(job.progress?.of).toBe(20);
    expect(job['engine']).toBe('cuda');
  });

  it('reads a finished job without progress', () => {
    const job = studioJobSchema.parse({
      ...runningJob,
      kind: 'voice',
      status: 'done',
      outputs: ['voice/1110-161213-34d47e.wav'],
      progress: null,
      finished: 1794330900,
    });
    expect(job.outputs).toEqual(['voice/1110-161213-34d47e.wav']);
  });

  it('reads /api/state and rejects one without a version', () => {
    const state = { version: '4.4.1', platform: 'spark', platform_label: 'DGX SPARK', ref2va: true };
    expect(studioStateSchema.parse(state).platform_label).toBe('DGX SPARK');
    expect(studioStateSchema.safeParse({ ...state, version: undefined }).success).toBe(false);
  });
});
