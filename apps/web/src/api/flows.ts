import { flowSchema, idSchema, type Flow } from '@spark-flow/core';
import { z } from 'zod';

// Our own API, apart from Studio's `/api` (proxied) and from the app's page routes.
const BASE = '/app-api/flows';

const summariesSchema = z.array(z.looseObject({ id: idSchema }));
const conflictSchema = z.object({ flow: flowSchema });
const errorSchema = z.looseObject({ error: z.string() });

async function json(res: Response, what: string): Promise<unknown> {
  if (!res.ok) throw new Error(`${what} failed (${res.status})`);
  return res.json();
}

const post = (url: string, body: unknown, method = 'POST') =>
  fetch(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export const fetchFlow = async (id: string): Promise<Flow> =>
  flowSchema.parse(await json(await fetch(`${BASE}/${id}`), 'Opening the flow'));

// The most recently edited flow, or a new one when there is none.
export async function openLatestFlow(): Promise<Flow> {
  const [latest] = summariesSchema.parse(await json(await fetch(BASE), 'Listing flows'));
  if (latest === undefined) return flowSchema.parse(await json(await post(BASE, { name: 'Untitled flow' }), 'Creating a flow'));
  return fetchFlow(latest.id);
}

// `conflict`: another copy saved first; its flow comes back and wins. `refused`: the server will not take this save
// (the flow is gone, or the body is invalid); sending it again cannot help. Network failures and 5xx throw.
export type SaveResult =
  | { kind: 'saved'; flow: Flow }
  | { kind: 'conflict'; flow: Flow }
  | { kind: 'refused'; error: string };

// `keepalive`: the page is going away; the request outlives it. Its body must stay small (64 KB), so the runner's
// fields, which the server keeps from its own copy anyway, are left out.
export async function saveFlow(flow: Flow, keepalive = false): Promise<SaveResult> {
  const body = keepalive
    ? { ...flow, nodes: flow.nodes.map((node) => ({ ...node, generations: [], pendingJob: undefined, submitting: undefined })) }
    : flow;
  const res = await fetch(`${BASE}/${flow.id}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    keepalive,
  });
  if (res.status === 409) return { kind: 'conflict', flow: conflictSchema.parse(await res.json()).flow };
  if (res.status >= 400 && res.status < 500) {
    const reason = errorSchema.safeParse(await res.json().catch(() => null)).data?.error;
    return { kind: 'refused', error: res.status === 404 ? 'This flow was deleted elsewhere' : (reason ?? `The server refused the save (${res.status})`) };
  }
  return { kind: 'saved', flow: flowSchema.parse(await json(res, 'Saving the flow')) };
}

const refusal = async (res: Response) =>
  errorSchema.safeParse(await res.json().catch(() => null)).data?.error ?? `The server answered ${res.status}`;

// Starts or cancels a node's run, or starts a "Run from here" at it. Resolves with the server's reason when it
// refuses, in plain words.
export type NodeAction = 'run' | 'run-from' | 'cancel';
export async function nodeAction(flowId: string, nodeId: string, action: NodeAction): Promise<string | null> {
  const res = await post(`${BASE}/${flowId}/nodes/${nodeId}/${action}`, {});
  return res.ok ? null : refusal(res);
}

// Deletes one of a node's generations; resolves with the stored flow. The files stay in Studio.
export async function deleteGeneration(flowId: string, nodeId: string, generationId: string): Promise<Flow> {
  const res = await fetch(`${BASE}/${flowId}/nodes/${nodeId}/generations/${generationId}`, { method: 'DELETE' });
  if (!res.ok) throw new Error(await refusal(res));
  return flowSchema.parse(await res.json());
}
