import { flowSchema, telaStatusSchema, type Flow, type TelaRefineBody, type TelaStatus } from '@spark-flow/core';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

const telaStatusKey = ['app', 'tela', 'status'];
const errorSchema = z.looseObject({ error: z.string() });

const telaJobSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('running'), stage: z.string(), at: z.number(), of: z.number() }),
  z.object({ state: z.literal('unknown') }),
]);
export type TelaJobView = z.infer<typeof telaJobSchema>;

async function readError(res: Response): Promise<string> {
  const parsed = errorSchema.safeParse(await res.json().catch(() => null));
  return parsed.data?.error ?? `Request failed (${res.status})`;
}

export const useTelaStatus = () =>
  useQuery<TelaStatus | null>({
    queryKey: telaStatusKey,
    queryFn: async () => {
      const res = await fetch('/app-api/tela/status');
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(await readError(res));
      return telaStatusSchema.parse(await res.json());
    },
    refetchInterval: 30_000,
    retry: false,
  });

export const useTelaJob = (jobId: string | undefined) =>
  useQuery<TelaJobView | null>({
    queryKey: ['app', 'tela', 'job', jobId],
    enabled: jobId !== undefined,
    queryFn: async () => {
      if (jobId === undefined) return null;
      const res = await fetch(`/app-api/tela/jobs/${encodeURIComponent(jobId)}`);
      if (!res.ok) return null;
      return telaJobSchema.parse(await res.json());
    },
    refetchInterval: 1500,
    retry: false,
  });

export async function approveTelaDraft(flowId: string, nodeId: string): Promise<Flow> {
  const res = await fetch(`/app-api/flows/${encodeURIComponent(flowId)}/nodes/${encodeURIComponent(nodeId)}/draft/approve`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  if (!res.ok) throw new Error(await readError(res));
  return flowSchema.parse(await res.json());
}

export async function refineTelaDraft(flowId: string, nodeId: string, body: TelaRefineBody): Promise<{ job: string }> {
  const res = await fetch(`/app-api/flows/${encodeURIComponent(flowId)}/nodes/${encodeURIComponent(nodeId)}/draft/refine`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await readError(res));
  return z.object({ job: z.string() }).parse(await res.json());
}

export async function discardTelaDraft(flowId: string, nodeId: string): Promise<void> {
  const res = await fetch(`/app-api/flows/${encodeURIComponent(flowId)}/nodes/${encodeURIComponent(nodeId)}/draft`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error(await readError(res));
}
