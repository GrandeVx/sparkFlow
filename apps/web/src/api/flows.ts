import { flowSchema, idSchema, type Flow } from '@spark-flow/core';
import { z } from 'zod';

const summariesSchema = z.array(z.looseObject({ id: idSchema }));
const conflictSchema = z.object({ flow: flowSchema });

async function json(res: Response, what: string): Promise<unknown> {
  if (!res.ok) throw new Error(`${what} failed (${res.status})`);
  return res.json();
}

const post = (url: string, body: unknown, method = 'POST') =>
  fetch(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

// The most recently edited flow, or a new one when there is none.
export async function openLatestFlow(): Promise<Flow> {
  const [latest] = summariesSchema.parse(await json(await fetch('/flows'), 'Listing flows'));
  if (latest === undefined) return flowSchema.parse(await json(await post('/flows', { name: 'Untitled flow' }), 'Creating a flow'));
  return flowSchema.parse(await json(await fetch(`/flows/${latest.id}`), 'Opening the flow'));
}

export type SaveResult = { ok: true; flow: Flow } | { ok: false; flow: Flow };

// A 409 means another copy saved first: its flow comes back and wins.
export async function saveFlow(flow: Flow): Promise<SaveResult> {
  const res = await post(`/flows/${flow.id}`, flow, 'PUT');
  if (res.status === 409) return { ok: false, flow: conflictSchema.parse(await res.json()).flow };
  return { ok: true, flow: flowSchema.parse(await json(res, 'Saving the flow')) };
}
