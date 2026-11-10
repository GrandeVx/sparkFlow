import { serve } from '@hono/node-server';
import { createApp } from './app';
import { loadConfig } from './config';
import { createFlowStore } from './flows/store';
import { llmClient, loadProviders } from './llm/client';
import { createRunner } from './runner/runner';
import { studioClient } from './studio-client';

const config = loadConfig(process.env);
const store = createFlowStore(config.dataDir);
const studio = studioClient(config.studioUrl, fetch);
const llm = llmClient(loadProviders(config.llmProvidersFile), fetch, studio.file);
const runner = createRunner({ store, studio, llm });
const app = createApp({ ...config, flows: { store, runner }, llm });

// requestTimeout 0: uploads up to 512 MB over Tailscale can outlast Node's 300 s default.
serve(
  { fetch: app.fetch, port: config.port, hostname: config.host, serverOptions: { requestTimeout: 0 } },
  (info) => console.info(`spark-flow server on http://${info.address}:${info.port} -> ${config.studioUrl}`),
);

runner.reattach().catch((error: unknown) => console.error('[runner] re-attaching to pending jobs failed:', error));
