import { serve } from '@hono/node-server';
import { createApp } from './app';
import { loadConfig } from './config';

const config = loadConfig(process.env);
const app = createApp(config);

// requestTimeout 0: uploads up to 512 MB over Tailscale can outlast Node's 300 s default.
serve(
  { fetch: app.fetch, port: config.port, hostname: config.host, serverOptions: { requestTimeout: 0 } },
  (info) => console.info(`spark-flow server on http://${info.address}:${info.port} -> ${config.studioUrl}`),
);
