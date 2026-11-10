import { z } from 'zod';
import { idSchema } from './flow';

// An OpenAI-compatible chat server, from the server's config file. `vision`: it takes pictures in a message.
export const llmProviderSchema = z.object({
  id: idSchema,
  label: z.string().min(1),
  // The server's root: `/v1/...` is added to it.
  baseUrl: z
    .url({ protocol: /^https?$/ })
    .transform((url) => url.replace(/\/+$/, ''))
    .refine((url) => !/^https?:\/\/[^/]*@/i.test(url) && !/[?#]/.test(url), 'a baseUrl has no credentials, query or hash')
    .refine((url) => !/^https?:\/\/[^/]+\/(.*\/)?v1$/i.test(url), 'a baseUrl ends before /v1, which is added to it'),
  model: z.string().min(1),
  vision: z.boolean(),
});
export type LlmProvider = z.infer<typeof llmProviderSchema>;
export const llmProvidersSchema = z
  .array(llmProviderSchema)
  .refine((list) => new Set(list.map((one) => one.id)).size === list.length, 'provider ids repeat');

// `GET /app-api/llm/providers`: each provider and whether it answers now.
export const llmProviderViewSchema = llmProviderSchema.omit({ baseUrl: true }).extend({ reachable: z.boolean() });
export type LlmProviderView = z.infer<typeof llmProviderViewSchema>;

// The provider an LLM node uses: its `provider` param while that is configured, else the first.
export function llmProviderOf<T extends { id: string }>(params: Readonly<Record<string, unknown>>, providers: readonly T[]): T | undefined {
  return providers.find((one) => one.id === params['provider']) ?? providers[0];
}
