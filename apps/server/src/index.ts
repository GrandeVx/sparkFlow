import { serve } from '@hono/node-server';
import type { Server } from 'node:http';
import { createApp } from './app';
import { loadConfig } from './config';
import { createFlowStore } from './flows/store';
import { llmClient, loadProviders } from './llm/client';
import { runCommand } from './llm/command';
import { llmServices } from './llm/service';
import { createRunner } from './runner/runner';
import { studioClient } from './studio-client';

// A config the server cannot start with exits with 78 (EX_CONFIG): systemd does not restart it (see deploy/).
const EX_CONFIG = 78;
// In-flight requests (a proxied event stream never ends by itself) get this long after SIGTERM.
const GRACE_MS = 5000;

const shutdown = new AbortController();

function start() {
  const config = loadConfig(process.env);
  const store = createFlowStore(config.dataDir);
  const studio = studioClient(config.studioUrl, fetch);
  const llm = llmClient(loadProviders(config.llmProvidersFile), fetch, studio.file);
  // The runner gives Studio no work while an LLM loads; the services ask the runner what it has in Studio.
  const runner = createRunner({ store, studio, llm, signal: shutdown.signal, studioBlocked: () => services.loading() });
  const services = llmServices({ providers: llm.providers, reachable: llm.reachable, studio, runs: runner, run: runCommand });
  const app = createApp({ ...config, flows: { store, runner }, llm, llmServices: services });
  return { config, app, runner };
}

let started: ReturnType<typeof start>;
try {
  started = start();
} catch (error) {
  console.error(`[server] cannot start: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(EX_CONFIG);
}
const { config, app, runner } = started;

// requestTimeout 0: uploads up to 512 MB over Tailscale can outlast Node's 300 s default.
const server = serve(
  { fetch: app.fetch, port: config.port, hostname: config.host, serverOptions: { requestTimeout: 0 } },
  (info) =>
    console.info(
      `spark-flow server on http://${info.address}:${info.port} -> ${config.studioUrl}${config.webDir ? `, serving ${config.webDir}` : ''}`,
    ),
) as Server;
server.on('error', (error) => {
  console.error('[server] listening failed:', error);
  process.exit(1);
});

runner.reattach().catch((error: unknown) => console.error('[runner] re-attaching to pending jobs failed:', error));

// Stops taking connections, lets requests in flight end, and cuts what is left after GRACE_MS. Runs, chains and
// pending jobs are in the flow files: the next start picks them up.
function stop(signal: string) {
  if (shutdown.signal.aborted) return;
  console.info(`[server] ${signal}: shutting down`);
  shutdown.abort();
  server.close(() => process.exit(0));
  server.closeIdleConnections();
  setTimeout(() => {
    server.closeAllConnections();
    process.exit(0);
  }, GRACE_MS).unref();
}
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT', () => stop('SIGINT'));
