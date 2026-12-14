import { assetPathSchema, llmProvidersSchema, videoEngineSchema, type LlmProvider, type StudioRequest, type VideoEngine } from '@spark-flow/core';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import type { StudioClient } from '../studio-client';

export type LlmClient = {
  providers: readonly LlmProvider[];
  // Whether it answers `GET /v1/models` within a short time.
  reachable(provider: LlmProvider): Promise<boolean>;
  // The answer to an LLM request (see buildLlmRequest); `truncated` when it stopped at the length limit. Throws on
  // any failure, an abort included.
  complete(request: StudioRequest, signal: AbortSignal): Promise<{ text: string; truncated: boolean }>;
};

// The services file: a list of LLM providers (as it first was), or `{ "llm": [...], "video": [...] }` with the video
// engines too. Ids are unique across both: a start or stop names one.
const servicesObjectSchema = z
  .object({ llm: llmProvidersSchema.default([]), video: z.array(videoEngineSchema).default([]) })
  .refine(({ llm, video }) => new Set([...llm, ...video].map((one) => one.id)).size === llm.length + video.length, 'service ids repeat');
const servicesListSchema = llmProvidersSchema.transform((llm) => ({ llm, video: [] as VideoEngine[] }));
export type ServicesFile = { llm: LlmProvider[]; video: VideoEngine[] };

// The providers and engines of the config file; none when it does not exist. An unreadable or invalid file stops
// the server.
export function loadServices(file: string): ServicesFile {
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      console.warn(`[llm] no provider file at ${file}: LLM nodes cannot run (see llm-providers.example.json)`);
      return { llm: [], video: [] };
    }
    throw new Error(`Invalid LLM provider file ${file}: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  }
  const parsed = (Array.isArray(json) ? servicesListSchema : servicesObjectSchema).safeParse(json);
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
  choices: z
    .array(z.looseObject({ message: z.looseObject({ content: z.string().nullable() }), finish_reason: z.string().nullish() }))
    .min(1),
});
const errorSchema = z.looseObject({ error: z.union([z.string(), z.looseObject({ message: z.string() })]) });

// A thinking model may put its reasoning before the answer: `<think>...</think>` first, only `...</think>` when the
// chat template opened the tag itself, or `<think>...` alone when it stopped while reasoning. Only reasoning that
// opens the answer is taken out; a tag later in the answer is the answer's.
export function withoutThinking(text: string): string {
  const open = '<think>';
  const close = '</think>';
  const start = text.trimStart();
  if (start.startsWith(open)) {
    const end = start.indexOf(close);
    return end < 0 ? '' : start.slice(end + close.length).trim();
  }
  const end = text.indexOf(close);
  return end >= 0 && !text.slice(0, end).includes(open) ? text.slice(end + close.length).trim() : text.trim();
}

// The most bytes of pictures one request carries, in all, before base64.
export const imageBytesLimit = 20 * 1024 * 1024;

const reachTimeout = 2_000;

// One adapter for every provider: the OpenAI-compatible `POST {baseUrl}/v1/chat/completions`, not streamed. Pictures
// are read locally and sent inline as data URLs, so the provider needs no route back to the server.
export function llmClient(
  providersOrFn: readonly LlmProvider[] | (() => readonly LlmProvider[]),
  fetchFn: typeof fetch,
  file: StudioClient['file'],
  timeoutMs = 10 * 60_000,
): LlmClient {
  const getProviders = typeof providersOrFn === 'function' ? providersOrFn : () => providersOrFn;
  const authHeaders = (provider: LlmProvider): Record<string, string> =>
    provider.apiKey ? { authorization: `Bearer ${provider.apiKey}` } : {};
  return {
    get providers() {
      return getProviders();
    },
    async reachable(provider) {
      try {
        return (
          await fetchFn(`${provider.baseUrl}/v1/models`, {
            headers: authHeaders(provider),
            signal: AbortSignal.timeout(reachTimeout),
          })
        ).ok;
      } catch {
        return false;
      }
    },
    async complete(request, signal) {
      const params = paramsSchema.parse(request.params);
      const provider = getProviders().find((one) => one.id === params.provider);
      if (provider === undefined) throw new Error(`The LLM ${params.provider} is no longer configured on the server`);
      const files = await Promise.all(
        params.images.map((path) =>
          file(path).catch((error: unknown) => {
            throw new Error(`Could not read ${path}`, { cause: error });
          }),
        ),
      );
      const bytes = files.reduce((sum, found) => sum + found.data.byteLength, 0);
      if (bytes > imageBytesLimit) {
        const mb = (n: number) => (n / 1024 / 1024).toFixed(1).replace(/\.0$/, '');
        throw new Error(`The connected images are ${mb(bytes)} MB; at most ${mb(imageBytesLimit)} MB in one request`);
      }
      const images = files.map((found) => ({
        type: 'image_url',
        image_url: { url: `data:${found.type};base64,${Buffer.from(found.data).toString('base64')}` },
      }));
      const messages = [
        ...(params.system === undefined ? [] : [{ role: 'system', content: params.system }]),
        { role: 'user', content: images.length === 0 ? params.prompt : [{ type: 'text', text: params.prompt }, ...images] },
      ];
      const res = await fetchFn(`${provider.baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...authHeaders(provider) },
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
      const [choice] = answer.data.choices;
      return { text: withoutThinking(choice?.message.content ?? ''), truncated: choice?.finish_reason === 'length' };
    },
  };
}
