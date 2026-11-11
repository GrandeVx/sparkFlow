import { useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { llmProvidersKey, videoEnginesKey } from './studio';

const refusalSchema = z.looseObject({ error: z.string(), runs: z.number().int().optional() });

// What a start or stop came to: taken, or refused in the server's words; `runs` when our LLM runs on it made a stop
// refused (sent again with `force`, it cancels them).
export type ServiceOutcome = { ok: true } | { ok: false; error: string; runs?: number };
// `engine`: a video engine (LTX-2.5) rather than an LLM.
export type ServiceAction = { id: string; action: 'start' | 'stop'; force?: boolean; engine?: boolean };

async function send({ id, action, force, engine }: ServiceAction): Promise<ServiceOutcome> {
  const res = await fetch(`/app-api/${engine ? 'engines' : 'llm/providers'}/${encodeURIComponent(id)}/${action}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(force ? { force: true } : {}),
  });
  if (res.ok) return { ok: true };
  const refused = refusalSchema.safeParse(await res.json().catch(() => null)).data;
  const error = refused?.error ?? `The ${action} request failed (${res.status})`;
  return refused?.runs === undefined ? { ok: false, error } : { ok: false, error, runs: refused.runs };
}

// Starts or stops an LLM service or a video engine through the server, which runs its configured command; both
// lists are read again (one's start may be refused because of the other).
export function useLlmService() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSettled: () => Promise.all([client.invalidateQueries({ queryKey: llmProvidersKey }), client.invalidateQueries({ queryKey: videoEnginesKey })]),
  });
}
