import { assetsFromOutputs, type Flow, type FlowNode, type Generation, type PendingJob, type StudioRequest } from '@spark-flow/core';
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

// The generation a finished Studio job leaves, or null while it is queued or running.
export function finished(job: JobState, pending: PendingJob): Generation | null {
  switch (job.status) {
    case 'done':
      return generation(job.id, pending.request, 'ok', assetsFromOutputs(job.outputs));
    case 'failed':
      return generation(job.id, pending.request, 'error', [], job.error ?? 'Studio reported the job failed');
    case 'cancelled':
      return generation(job.id, pending.request, 'cancelled');
    default:
      return null;
  }
}

export const withNode = (flow: Flow, nodeId: string, change: (node: FlowNode) => FlowNode): Flow => ({
  ...flow,
  nodes: flow.nodes.map((node) => (node.id === nodeId ? change(node) : node)),
});

export const nodeIn = (flow: Flow | null | undefined, nodeId: string) => flow?.nodes.find((node) => node.id === nodeId);

// Running in Studio or an LLM, or being submitted.
export const inFlight = (node: FlowNode) => node.pendingJob !== undefined || node.submitting !== undefined;
