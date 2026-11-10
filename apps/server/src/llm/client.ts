import { assetPathSchema, llmProvidersSchema, type LlmProvider, type StudioRequest } from '@spark-flow/core';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import type { StudioClient } from '../studio-client';

export type LlmClient = {
  providers: readonly LlmProvider[];
  // Whether it answers `GET /v1/models` within a short time.
  reachable(provider: LlmProvider): Promise<boolean>;
  // The answer to an LLM request (see buildLlmRequest). Throws on any failure, an abort included.
  complete(request: StudioRequest, signal: AbortSignal): Promise<string>;
};

// The providers of the config file; none when it does not exist. An unreadable or invalid file stops the server.
export function loadProviders(file: string): LlmProvider[] {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      console.warn(`[llm] no provider file at ${file}: LLM nodes cannot run (see llm-providers.example.json)`);
      return [];
    }
    throw error;
  }
  const parsed = llmProvidersSchema.safeParse(JSON.parse(text));
  if (!parsed.success) throw new Error(`Invalid LLM provider file ${file}: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

const paramsSchema = z.object({
  provider: z.string(),
  model: z.string(),
  prompt: z.string(),
  system: z.string().optional(),
  // Paths inside Studio's data folder only: each becomes a `/files/` URL.
  images: z.array(assetPathSchema),
});
// The OpenAI chat completion, as far as we read it.
const answerSchema = z.looseObject({
  choices: z.array(z.looseObject({ message: z.looseObject({ content: z.string().nullable() }) })).min(1),
});
const errorSchema = z.looseObject({ error: z.union([z.string(), z.looseObject({ message: z.string() })]) });

// A thinking model may put its reasoning before the answer.
const withoutThinking = (text: string) => text.replace(/^\s*<think>[\s\S]*?<\/think>/, '').trim();

const reachTimeout = 2_000;

// One adapter for every provider: the OpenAI-compatible `POST {baseUrl}/v1/chat/completions`, not streamed. Pictures
// are read from Studio here and sent inline as data URLs, so the provider needs no route to Studio.
export function llmClient(
  providers: readonly LlmProvider[],
  fetchFn: typeof fetch,
  file: StudioClient['file'],
  timeoutMs = 10 * 60_000,
): LlmClient {
  return {
    providers,
    async reachable(provider) {
      try {
        return (await fetchFn(`${provider.baseUrl}/v1/models`, { signal: AbortSignal.timeout(reachTimeout) })).ok;
      } catch {
        return false;
      }
    },
    async complete(request, signal) {
      const params = paramsSchema.parse(request.params);
      const provider = providers.find((one) => one.id === params.provider);
      if (provider === undefined) throw new Error(`The LLM ${params.provider} is no longer configured on the server`);
      const images = await Promise.all(
        params.images.map(async (path) => {
          const found = await file(path).catch((error: unknown) => {
            throw new Error(`Could not read ${path} from Studio`, { cause: error });
          });
          return { type: 'image_url', image_url: { url: `data:${found.type};base64,${Buffer.from(found.data).toString('base64')}` } };
        }),
      );
      const messages = [
        ...(params.system === undefined ? [] : [{ role: 'system', content: params.system }]),
        { role: 'user', content: images.length === 0 ? params.prompt : [{ type: 'text', text: params.prompt }, ...images] },
      ];
      const res = await fetchFn(`${provider.baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: params.model, messages, stream: false }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
      });
      const body: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        const error = errorSchema.safeParse(body).data?.error;
        throw new Error(
          `${provider.label} answered ${res.status}${error === undefined ? '' : `: ${typeof error === 'string' ? error : error.message}`}`,
        );
      }
      const answer = answerSchema.safeParse(body);
      if (!answer.success) throw new Error(`${provider.label} answered in a form we do not read`);
      return withoutThinking(answer.data.choices[0]?.message.content ?? '');
    },
  };
}
