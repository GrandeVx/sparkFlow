import { llmEndpointViewSchema, type LlmEndpointInput, type LlmEndpointView } from '@spark-flow/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';

const settingsKey = ['app', 'llm', 'settings'];
const errorSchema = z.looseObject({ error: z.string() });

export const useLlmSettings = () =>
  useQuery<LlmEndpointView[]>({
    queryKey: settingsKey,
    queryFn: async () => {
      const res = await fetch('/app-api/llm/settings');
      if (res.status === 404) return [];
      if (!res.ok) throw new Error(`Could not load LLM settings (${res.status})`);
      return z.array(llmEndpointViewSchema).parse(await res.json());
    },
    retry: false,
  });

export function useSaveLlmSettings() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (items: readonly LlmEndpointInput[]) => {
      const res = await fetch('/app-api/llm/settings', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(items),
      });
      if (!res.ok) {
        const msg = errorSchema.safeParse(await res.json().catch(() => null)).data?.error ?? `Save failed (${res.status})`;
        throw new Error(msg);
      }
      return z.array(llmEndpointViewSchema).parse(await res.json());
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: settingsKey });
      void client.invalidateQueries({ queryKey: ['app', 'llm', 'providers'] });
    },
  });
}
