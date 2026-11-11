import { serve } from '@hono/node-server';
import { characterSchema, placeSchema } from '@spark-flow/core';
import { mkdirSync } from 'node:fs';
import type { Server } from 'node:http';
import path from 'node:path';
import { createApp } from './app';
import { loadConfig } from './config';
import { comfyClient } from './engines/comfy';
import { engineService } from './engines/routes';
import { createFlowStore } from './flows/store';
import { createEntryStore } from './library/store';
import { createWorkshop, entryNamed } from './library/workshop';
import { llmClient, loadServices } from './llm/client';
import { commandRunner, runCommand } from './llm/command';
import { createMixer } from './runner/mix';
import { ownUploader } from './runner/own';
import { createRunner } from './runner/runner';
import { createServices } from './services/service';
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
  const file = loadServices(config.llmProvidersFile);
  const llm = llmClient(file.llm, fetch, studio.file);
  // The runner gives Studio no work while an LLM loads or a video engine is up; the services ask the runner what it
  // has in Studio.
  const studioBlocked = () => services.studioBlocked();
  // A Composition's mix runs ffmpeg and ffprobe from the server's own PATH, into <DATA_DIR>/media; an engine's clips
  // are saved there too.
  const mediaDir = path.join(config.dataDir, 'media');
  mkdirSync(mediaDir, { recursive: true });
  const comfy = comfyClient(file.video, fetch, mediaDir);
  const mix = createMixer({ studioUrl: config.studioUrl, fetch, mediaDir, run: commandRunner(10_000, process.env['PATH']) });
  const toStudio = ownUploader(studio.upload, mediaDir);
  const runner = createRunner({ store, studio, llm, comfy, signal: shutdown.signal, studioBlocked, mix, toStudio });
  // The library's pictures: their own flows (one per entry, under <DATA_DIR>/library) and runner, sharing the store
  // and so its locks.
  const pictures = createFlowStore(path.join(config.dataDir, 'library'));
  const pictureRunner = createRunner({ store: pictures, studio, signal: shutdown.signal, studioBlocked, named: entryNamed });
  const library = {
    characters: createEntryStore(config.dataDir, 'characters', characterSchema),
    places: createEntryStore(config.dataDir, 'places', placeSchema),
    workshop: createWorkshop(pictures, pictureRunner),
  };
  const runs = {
    runsOn: runner.runsOn,
    cancelRunsOn: runner.cancelRunsOn,
    studioActivity: async () => (await runner.studioActivity()) ?? (await pictureRunner.studioActivity()),
  };
  // The LLMs and the video engines are started and stopped together: only one of them fits beside Studio.
  const services = createServices({
    providers: [...llm.providers, ...comfy.engines.map(engineService)],
    reachable: (one) => ('engine' in one ? comfy.reachable(one) : llm.reachable(one)),
    studio,
    runs,
    run: runCommand,
  });
  const app = createApp({ ...config, flows: { store, runner }, library, llm, llmServices: services, comfy, mediaDir });
  return { config, app, runners: [runner, pictureRunner] };
}

let started: ReturnType<typeof start>;
try {
  started = start();
} catch (error) {
  console.error(`[server] cannot start: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(EX_CONFIG);
}
const { config, app, runners } = started;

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

for (const runner of runners) {
  runner.reattach().catch((error: unknown) => console.error('[runner] re-attaching to pending jobs failed:', error));
}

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
