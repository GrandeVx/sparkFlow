import { z } from 'zod';

const wildcardHosts = new Set(['0.0.0.0', '::', '']);

const configSchema = z.object({
  STUDIO_URL: z
    .url({ protocol: /^https?$/ })
    .refine((url) => !/[?#]/.test(url), 'STUDIO_URL must not contain a query or a hash')
    .default('http://gx10-spark:7870'),
  PORT: z.coerce.number().int().min(1).max(65535).default(7880),
  HOST: z.string().min(1).default('127.0.0.1'),
  // Comma-separated host names (no port) that may appear in the Host header.
  ALLOWED_HOSTS: z.string().optional(),
  // Flow files live in `<DATA_DIR>/flows`.
  DATA_DIR: z.string().min(1).default('./data'),
  // The LLM providers and video engines, as JSON (see llm-providers.example.json and deploy/llm-providers.spark.json).
  LLM_PROVIDERS_FILE: z.string().min(1).default('./llm-providers.json'),
  // The built web app (apps/web/dist) to serve; unset in dev, where Vite serves it.
  WEB_DIR: z.string().min(1).optional(),
  // Optional path to the patched native Tela `h3` binary and its models directory.
  TELA_BIN: z.string().min(1).optional(),
  TELA_MODELS_DIR: z.string().min(1).optional(),
  // Maximum disk budget for Draft -> Refine x0 latent checkpoints (default 2 GB).
  LATENT_CACHE_MAX_MB: z.coerce.number().int().min(64).max(65536).default(2048),
});

export type Config = {
  studioUrl: string;
  port: number;
  host: string;
  allowedHosts: readonly string[];
  dataDir: string;
  llmProvidersFile: string;
  webDir: string | undefined;
  telaBin: string | undefined;
  telaModelsDir: string | undefined;
  latentCacheMaxMb: number;
};

function parseHosts(list: string): string[] {
  return list
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter((host) => host !== '');
}

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const parsed = configSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Invalid environment: ${z.prettifyError(parsed.error)}`);
  }
  const { STUDIO_URL, PORT, HOST, ALLOWED_HOSTS, DATA_DIR, LLM_PROVIDERS_FILE, WEB_DIR, TELA_BIN, TELA_MODELS_DIR, LATENT_CACHE_MAX_MB } = parsed.data;
  const defaults = ['127.0.0.1', 'localhost', ...(wildcardHosts.has(HOST) ? [] : [HOST])];
  return {
    studioUrl: STUDIO_URL.replace(/\/+$/, ''),
    port: PORT,
    host: HOST,
    allowedHosts: [...new Set(parseHosts(ALLOWED_HOSTS ?? defaults.join(',')))],
    dataDir: DATA_DIR,
    llmProvidersFile: LLM_PROVIDERS_FILE,
    webDir: WEB_DIR,
    telaBin: TELA_BIN,
    telaModelsDir: TELA_MODELS_DIR,
    latentCacheMaxMb: LATENT_CACHE_MAX_MB,
  };
}
