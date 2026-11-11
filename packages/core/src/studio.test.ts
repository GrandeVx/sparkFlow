import { describe, expect, it } from 'vitest';
import { studioActionsSchema, studioProbeSchema, studioJobSchema, studioJobViewSchema, studioStateSchema } from './studio';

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

  it("keeps a job's live preview only when it is a path inside Studio's data folder", () => {
    expect(studioJobViewSchema.parse({ ...runningJob, preview: 'previews/j.jpg' }).preview).toBe('previews/j.jpg');
    expect(studioJobViewSchema.parse({ ...runningJob, preview: '../etc/passwd' }).preview).toBeNull();
  });

  it('reads /api/state and rejects one without a version', () => {
    const state = { version: '4.4.1', platform: 'spark', platform_label: 'DGX SPARK', ref2va: true };
    expect(studioStateSchema.parse(state).platform_label).toBe('DGX SPARK');
    expect(studioStateSchema.safeParse({ ...state, version: undefined }).success).toBe(false);
  });

  it('reads the upscale of /api/actions, and tolerates a Studio without ReCaVSR or an odd upscale', () => {
    // Trimmed from the live `/api/actions` on the Spark (2026-11-11).
    const upscale = {
      title: 'Upscale',
      ready: true,
      why: '',
      lora: 'video-upscaler',
      lora_name: 'Video Upscaler LoRA',
      author: 'dntpi',
      megapixels: [1.0, 2.0, 3.0, 4.0],
      megapixel: 2.0,
      recavsr_ready: true,
      recavsr_why: '',
    };
    const turnaround = { title: 'Turnaround sheet', ready: true, why: '', sizes: [512, 1024, 2048], size: 1024 };
    const actions = studioActionsSchema.parse({ turnaround, upscale });
    expect(actions.upscale).toMatchObject({ megapixels: [1, 2, 3, 4], megapixel: 2, recavsr_ready: true, lora_name: 'Video Upscaler LoRA' });
    expect(actions['turnaround']).toEqual(turnaround);
    const older = Object.fromEntries(Object.entries(upscale).filter(([key]) => !key.startsWith('recavsr')));
    expect(studioActionsSchema.parse({ upscale: older }).upscale).toMatchObject({ recavsr_ready: false, recavsr_why: '' });
    const sizeless = Object.fromEntries(Object.entries(upscale).filter(([key]) => !key.startsWith('megapixel')));
    expect(studioActionsSchema.parse({ upscale: sizeless }).upscale).toMatchObject({ ready: true, megapixels: [] });
    expect(studioActionsSchema.parse({ upscale: { ready: 'yes' } }).upscale).toBeUndefined();
  });

  it('reads /api/probe for a clip and for a song', () => {
    // The live answers for a render and a music take on the Spark (2026-11-11).
    const clip = studioProbeSchema.parse({ width: 864, height: 480, frames: '124', duration: 5.167, sound: true });
    expect(clip).toMatchObject({ width: 864, height: 480, duration: 5.167, sound: true });
    const song = studioProbeSchema.parse({ width: null, height: null, frames: null, duration: 10.038667, sound: true });
    expect(song).toMatchObject({ width: null, height: null, duration: 10.038667 });
    expect(studioProbeSchema.parse({ duration: 'long' }).duration).toBeNull();
  });
});
