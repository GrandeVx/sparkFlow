import { assetsFromOutputs, timingOf, type Flow, type FlowNode, type Generation, type PendingJob, type StudioRequest } from '@spark-flow/core';
import type { JobState } from '../studio-client';

export const now = () => new Date().toISOString();
export const ageMs = (iso: string) => Date.now() - Date.parse(iso);

export function generation(
  id: string,
  request: StudioRequest,
  status: Generation['status'],
  assets: Generation['assets'] = [],
  error?: string,
): Generation {
  return { id, createdAt: now(), status, request, assets, ...(error === undefined ? {} : { error }) };
}

// Statuses Studio gives a job (app/server.py queue_job(), run(), cancel()).
export const knownStatuses = new Set(['queued', 'running', 'done', 'failed', 'cancelled']);

// A Studio job's timing: its wait and its render on Studio's own clock, so a clock apart from ours does not count.
export function studioTiming(job: JobState, pending: PendingJob, finishedAt: string): Generation['timing'] {
  const { created, started, finished: ended } = job;
  const span = (from: number | null | undefined, to: number | null | undefined) => (from == null || to == null || to < from ? undefined : (to - from) * 1000);
  return timingOf({
    queuedAt: pending.submittedAt,
    startedAt: started == null ? undefined : new Date(started * 1000).toISOString(),
    finishedAt,
    waitMs: span(created, started),
    workMs: span(started, ended),
  });
}

// The generation a finished Studio job leaves, or null while it is queued or running.
export function finished(job: JobState, pending: PendingJob): Generation | null {
  const timed = (made: Generation): Generation => ({ ...made, timing: studioTiming(job, pending, made.createdAt) });
  switch (job.status) {
    case 'done':
      return timed(generation(job.id, pending.request, 'ok', assetsFromOutputs(job.outputs)));
    case 'failed':
      return timed(generation(job.id, pending.request, 'error', [], job.error ?? 'Studio reported the job failed'));
    case 'cancelled':
      return timed(generation(job.id, pending.request, 'cancelled'));
    default:
      return null;
  }
}

// `ended` with its facts, and if it has no timing of its own, one from our submit (which tells no run time).
export function withRun(ended: Generation, pending: PendingJob, facts: Generation['facts']): Generation {
  const timing = ended.timing ?? timingOf({ queuedAt: pending.submittedAt, finishedAt: ended.createdAt });
  return { ...ended, timing, ...(facts === undefined ? {} : { facts }) };
}

export const withNode = (flow: Flow, nodeId: string, change: (node: FlowNode) => FlowNode): Flow => ({
  ...flow,
  nodes: flow.nodes.map((node) => (node.id === nodeId ? change(node) : node)),
});

export const nodeIn = (flow: Flow | null | undefined, nodeId: string) => flow?.nodes.find((node) => node.id === nodeId);

// Running in Studio or an LLM, or being submitted.
export const inFlight = (node: FlowNode) => node.pendingJob !== undefined || node.submitting !== undefined;
