import { serve } from '@hono/node-server';
import { createApp } from './app';
import { loadConfig } from './config';
import { createFlowStore } from './flows/store';
import { createRunner } from './runner/runner';
import { studioClient } from './studio-client';

const config = loadConfig(process.env);
const store = createFlowStore(config.dataDir);
const runner = createRunner({ store, studio: studioClient(config.studioUrl, fetch) });
const app = createApp({ ...config, flows: { store, runner } });

// requestTimeout 0: uploads up to 512 MB over Tailscale can outlast Node's 300 s default.
serve(
  { fetch: app.fetch, port: config.port, hostname: config.host, serverOptions: { requestTimeout: 0 } },
  (info) => console.info(`spark-flow server on http://${info.address}:${info.port} -> ${config.studioUrl}`),
);

runner.reattach().catch((error: unknown) => console.error('[runner] re-attaching to pending jobs failed:', error));
