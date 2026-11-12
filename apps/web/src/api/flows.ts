import { flowSchema, idSchema, mediaAssetSchema, type Flow } from '@spark-flow/core';
import { z } from 'zod';

// Our own API, apart from Studio's `/api` (proxied) and from the app's page routes.
const BASE = '/app-api/flows';

// `cover`: the newest picture or clip in it. `running`: deleting it cancels a run in progress.
const summarySchema = z.object({
  id: idSchema,
  name: z.string(),
  updatedAt: z.string(),
  cover: mediaAssetSchema.nullable().catch(null),
  running: z.boolean().catch(false),
});
export type FlowSummary = z.infer<typeof summarySchema>;
const conflictSchema = z.object({ flow: flowSchema });
const errorSchema = z.looseObject({ error: z.string() });

async function json(res: Response, what: string): Promise<unknown> {
  if (!res.ok) throw new Error(`${what} failed (${res.status})`);
  return res.json();
}

const post = (url: string, body: unknown, method = 'POST') =>
  fetch(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export const fetchFlow = async (id: string): Promise<Flow> =>
  flowSchema.parse(await json(await fetch(`${BASE}/${encodeURIComponent(id)}`), 'Opening the flow'));

// The flow, or null when there is none with that id.
export async function findFlow(id: string): Promise<Flow | null> {
  const res = await fetch(`${BASE}/${encodeURIComponent(id)}`);
  return res.status === 404 ? null : flowSchema.parse(await json(res, 'Opening the flow'));
}

// Every flow, most recently edited first.
export const listFlows = async (): Promise<FlowSummary[]> => z.array(summarySchema).parse(await json(await fetch(BASE), 'Listing flows'));

export const createFlow = async (name = 'Untitled flow'): Promise<Flow> =>
  flowSchema.parse(await json(await post(BASE, { name }), 'Creating a flow'));

export const duplicateFlow = async (id: string): Promise<Flow> =>
  flowSchema.parse(await json(await post(`${BASE}/${id}/duplicate`, {}), 'Duplicating the flow'));

// Deleting a flow cancels its runs in progress on the server.
export async function deleteFlow(id: string): Promise<void> {
  const res = await fetch(`${BASE}/${id}`, { method: 'DELETE' });
  if (!res.ok && res.status !== 404) throw new Error(`Deleting the flow failed (${res.status})`);
}

// `conflict`: another copy saved first; its flow comes back and wins. `refused`: the server will not take this save
// (the flow is gone, or the body is invalid); sending it again cannot help. Network failures and 5xx throw.
export type SaveResult =
  | { kind: 'saved'; flow: Flow }
  | { kind: 'conflict'; flow: Flow }
  | { kind: 'refused'; error: string };

// What a save sends: the client's part of the flow. The runner's fields (each node's generations, job in flight and
// submission, the flow's chain) are left out: the server keeps its own copy of them whatever a save says.
const clientPart = (flow: Flow): Flow => ({
  ...flow,
  chain: undefined,
  nodes: flow.nodes.map((node) => ({ ...node, generations: [], pendingJob: undefined, submitting: undefined })),
});

// The most a request that outlives its page may carry (the browser's keepalive limit is 64 KB in all).
const KEEPALIVE_MAX = 60_000;

// `keepalive`: the page is going away; the request outlives it, when its body is small enough. A bigger one is sent
// as a plain request, which a closing page may cut short (leaving the page asks first while a save is pending).
export async function saveFlow(flow: Flow, keepalive = false): Promise<SaveResult> {
  const body = JSON.stringify(clientPart(flow));
  const res = await fetch(`${BASE}/${flow.id}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body,
    keepalive: keepalive && new TextEncoder().encode(body).length <= KEEPALIVE_MAX,
  });
  if (res.status === 409) return { kind: 'conflict', flow: conflictSchema.parse(await res.json()).flow };
  if (res.status >= 400 && res.status < 500) {
    const reason = errorSchema.safeParse(await res.json().catch(() => null)).data?.error;
    return { kind: 'refused', error: res.status === 404 ? 'This flow was deleted elsewhere' : (reason ?? `The server refused the save (${res.status})`) };
  }
  return { kind: 'saved', flow: flowSchema.parse(await json(res, 'Saving the flow')) };
}

// Writes `change` of the stored flow as a client save. Throws when another copy saved first or the server refuses.
export async function changeFlow(id: string, change: (flow: Flow) => Flow): Promise<Flow> {
  const result = await saveFlow(change(await fetchFlow(id)));
  if (result.kind === 'saved') return result.flow;
  throw new Error(result.kind === 'conflict' ? 'The flow changed meanwhile; try again' : result.error);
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
