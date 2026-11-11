import type { StudioJobList, StudioJobView } from '@spark-flow/core';
import { describe, expect, it } from 'vitest';
import { runView } from './runView';

const request = { kind: 'scout', params: {} };
const pending = { pendingJob: { jobId: 'j2', request, submittedAt: '2026-11-10T10:00:00.000Z' } };
const listed = (id: string, status: string): StudioJobList[number] => ({ id, status, progress: null });
// Newest first, as Studio streams it.
const jobs: StudioJobList = [listed('j3', 'queued'), listed('j2', 'queued'), listed('j1', 'running'), listed('j0', 'done')];
const polled = (extra: Partial<StudioJobView>): StudioJobView => ({
  id: 'j2',
  kind: 'scout',
  status: 'running',
  title: '',
  outputs: [],
  progress: { stage: 'picture', at: 3, of: 8 },
  error: null,
  created: 0,
  started: 0,
  finished: null,
  ...extra,
});

describe('runView', () => {
  it('is idle without a job, and starting while the run is sent or submitted', () => {
    expect(runView({}, false, undefined, [])).toEqual({ state: 'idle' });
    expect(runView({}, true, undefined, [])).toEqual({ state: 'starting' });
    expect(runView({ submitting: { token: 't', title: 'x', request, at: '2026-11-10T10:00:00.000Z' } }, false, undefined, [])).toEqual({
      state: 'starting',
    });
    expect(runView(pending, false, undefined, [])).toEqual({ state: 'starting' });
  });

  it('counts the running job and the older queued ones ahead of a queued job', () => {
    expect(runView(pending, false, undefined, jobs)).toEqual({ state: 'queued', ahead: 1 });
    const later = [listed('j2', 'queued'), listed('j1', 'queued'), listed('j0', 'running')];
    expect(runView(pending, false, undefined, later)).toEqual({ state: 'queued', ahead: 2 });
  });

  it('shows progress and the live preview while running, and finishing once Studio is done', () => {
    const job = polled({ preview: 'previews/j2.jpg', preview_at: 17 });
    expect(runView(pending, false, job, [listed('j2', 'running')])).toEqual({
      state: 'running',
      stage: 'picture',
      at: 3,
      of: 8,
      preview: '/files/previews/j2.jpg?v=17',
    });
    expect(runView(pending, false, job, [listed('j2', 'done')])).toEqual({ state: 'finishing' });
    expect(runView(pending, false, polled({ status: 'failed' }), [])).toEqual({ state: 'finishing' });
    // A Composition's export is done and our server mixes its sound: still running, whatever Studio says.
    const mixing = { pendingJob: { ...pending.pendingJob, mixing: 'exports/j2.mp4' } };
    expect(runView(mixing, false, job, [listed('j2', 'done')])).toEqual({ state: 'running', stage: 'mixing the audio', at: 0, of: 0, preview: null });
  });

  it('ignores a poll of another job', () => {
    expect(runView(pending, false, polled({ id: 'other' }), [listed('j2', 'queued')])).toEqual({ state: 'queued', ahead: 0 });
  });

  it("shows a run on an engine of ours from where the engine says it is, never from Studio's jobs", () => {
    const ltx = { pendingJob: { jobId: 'ltx-1', request: { kind: 'video', target: 'ltx' as const, params: { engine: 'ltx25' } }, submittedAt: '2026-11-10T10:00:00.000Z' } };
    expect(runView(ltx, false, undefined, jobs)).toEqual({ state: 'starting' });
    expect(runView(ltx, false, undefined, jobs, { state: 'queued', ahead: 1 })).toEqual({ state: 'queued', ahead: 1 });
    expect(runView(ltx, false, undefined, jobs, { state: 'running' })).toEqual({ state: 'running', stage: 'rendering', at: 0, of: 0, preview: null });
    expect(runView(ltx, false, undefined, jobs, { state: 'done' })).toEqual({ state: 'finishing' });
  });
});
