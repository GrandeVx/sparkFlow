import { z } from 'zod';
import { idSchema } from './flow';

// A command the server runs as it is, without a shell: the program's absolute path, then its arguments.
export const commandSchema = z
  .array(z.string().min(1))
  .min(1)
  .refine((argv) => argv[0]?.startsWith('/') === true, 'a command starts with the absolute path of its program');

// A service's root URL, without a trailing slash, credentials, query or hash.
export const rootUrlSchema = z
  .url({ protocol: /^https?$/ })
  .transform((url) => url.replace(/\/+$/, ''))
  .refine((url) => !/^https?:\/\/[^/]*@/i.test(url) && !/[?#]/.test(url), 'a baseUrl has no credentials, query or hash');

// A systemd service name, read with `systemctl show` (apps/server services/service.ts).
export const unitSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_.@-]{0,200}\.service$/, 'a unit is a systemd service name, such as llm.service');

// An OpenAI-compatible chat server, from the server's config file. `vision`: it takes pictures in a message.
// `start` and `stop`: how the server starts and stops the service, from the UI; without them it is only used.
// `unit`: the systemd unit `start` runs, whose state the server reads (a unit still activating is still loading).
export const llmProviderSchema = z
  .object({
    id: idSchema,
    label: z.string().min(1),
    // The server's root: `/v1/...` is added to it.
    baseUrl: rootUrlSchema.refine((url) => !/^https?:\/\/[^/]+\/(.*\/)?v1$/i.test(url), 'a baseUrl ends before /v1, which is added to it'),
    model: z.string().min(1),
    vision: z.boolean(),
    // Optional Bearer token for remote or authenticated OpenAI-compatible endpoints.
    apiKey: z.string().min(1).optional(),
    start: commandSchema.optional(),
    stop: commandSchema.optional(),
    // How long a start may take until the service answers.
    startTimeoutSec: z.number().int().min(10).max(4 * 3600).optional(),
    unit: unitSchema.optional(),
  })
  .refine((one) => (one.start === undefined) === (one.stop === undefined), 'start and stop come together')
  .refine((one) => one.start !== undefined || one.startTimeoutSec === undefined, 'startTimeoutSec needs start')
  .refine((one) => one.start !== undefined || one.unit === undefined, 'unit needs start');
export type LlmProvider = z.infer<typeof llmProviderSchema>;
export const llmProvidersSchema = z
  .array(llmProviderSchema)
  .refine((list) => new Set(list.map((one) => one.id)).size === list.length, 'provider ids repeat');

// User-configured OpenAI-compatible LLM endpoint saved via Settings (`PUT /app-api/llm/settings`).
export const llmEndpointInputSchema = z.object({
  id: idSchema,
  label: z.string().trim().min(1).max(80),
  baseUrl: rootUrlSchema.refine((url) => !/^https?:\/\/[^/]+\/(.*\/)?v1$/i.test(url), 'a baseUrl ends before /v1, which is added to it'),
  model: z.string().trim().min(1).max(200),
  vision: z.boolean().default(false),
  // Empty string clears a saved key; undefined keeps any existing saved key.
  apiKey: z.string().max(512).optional(),
});
export type LlmEndpointInput = z.infer<typeof llmEndpointInputSchema>;
export const llmEndpointsInputSchema = z
  .array(llmEndpointInputSchema)
  .max(16)
  .refine((list) => new Set(list.map((one) => one.id)).size === list.length, 'endpoint ids repeat');

// Returned by `GET /app-api/llm/settings` (never sends the raw apiKey back to the browser).
export const llmEndpointViewSchema = z.object({
  id: idSchema,
  label: z.string(),
  baseUrl: z.string(),
  model: z.string(),
  vision: z.boolean(),
  apiKeySet: z.boolean(),
});
export type LlmEndpointView = z.infer<typeof llmEndpointViewSchema>;

// A service the server starts and stops, as the server last saw it; `since` (ISO) is when it got there.
export const llmServiceStates = ['stopped', 'starting', 'running', 'stopping', 'failed'] as const;
export const llmServiceSchema = z.object({
  state: z.enum(llmServiceStates),
  since: z.string(),
  error: z.string().optional(),
});
export type LlmService = z.infer<typeof llmServiceSchema>;

// `GET /app-api/llm/providers`: each provider and whether it answers now; `service` only for one the server starts
// and stops.
export const llmProviderViewSchema = z.object({
  id: idSchema,
  label: z.string(),
  model: z.string(),
  vision: z.boolean(),
  reachable: z.boolean(),
  service: llmServiceSchema.optional(),
});
export type LlmProviderView = z.infer<typeof llmProviderViewSchema>;

// The provider an LLM node uses: its `provider` param while that is configured, else the first.
export function llmProviderOf<T extends { id: string }>(params: Readonly<Record<string, unknown>>, providers: readonly T[]): T | undefined {
  return providers.find((one) => one.id === params['provider']) ?? providers[0];
}

// A service the server starts holds the Spark's memory while it loads, runs or stops: an image or video job beside
// it may run out of memory. Nothing blocks the job; these words warn about it.
export function llmWarnings(providers: readonly LlmProviderView[] | undefined): string[] {
  return (providers ?? []).flatMap(({ label, service }) =>
    service?.state === 'starting'
      ? [`${label} is loading: stop it before generating images or video`]
      : service?.state === 'running' || service?.state === 'stopping'
        ? [`${label} is loaded: stop it before generating images or video`]
        : [],
  );
}
