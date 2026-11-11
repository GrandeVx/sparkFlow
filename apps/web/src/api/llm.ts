import { useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { llmProvidersKey } from './studio';

const refusalSchema = z.looseObject({ error: z.string(), runs: z.number().int().optional() });

// What a start or stop came to: taken, or refused in the server's words; `runs` when our LLM runs on it made a stop
// refused (sent again with `force`, it cancels them).
export type ServiceOutcome = { ok: true } | { ok: false; error: string; runs?: number };
export type ServiceAction = { id: string; action: 'start' | 'stop'; force?: boolean };

async function send({ id, action, force }: ServiceAction): Promise<ServiceOutcome> {
  const res = await fetch(`/app-api/llm/providers/${encodeURIComponent(id)}/${action}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(force ? { force: true } : {}),
  });
  if (res.ok) return { ok: true };
  const refused = refusalSchema.safeParse(await res.json().catch(() => null)).data;
  const error = refused?.error ?? `The ${action} request failed (${res.status})`;
  return refused?.runs === undefined ? { ok: false, error } : { ok: false, error, runs: refused.runs };
}

// Starts or stops an LLM service through the server, which runs its configured command; the list is read again.
export function useLlmService() {
  const client = useQueryClient();
  return useMutation({ mutationFn: send, onSettled: () => client.invalidateQueries({ queryKey: llmProvidersKey }) });
}
