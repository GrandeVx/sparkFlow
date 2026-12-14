import { serve } from '@hono/node-server';
import { characterSchema, placeSchema } from '@spark-flow/core';
import { mkdirSync } from 'node:fs';
import type { Server } from 'node:http';
import path from 'node:path';
import { createApp } from './app';
import { loadConfig } from './config';
import { studioDownload } from './download';
import { comfyClient } from './engines/comfy';
import { engineService } from './engines/routes';
import { createTelaRunner } from './engines/tela';
import { createFlowStore } from './flows/store';
import { createLatentStore } from './latents/store';
import { createEntryStore } from './library/store';
import { createWorkshop, entryNamed } from './library/workshop';
import { llmClient, loadServices } from './llm/client';
import { commandRunner, runCommand } from './llm/command';
import { createLlmSettings } from './llm/settings';
import { createFrameExtractor } from './runner/frame';
import { createTrimmer } from './runner/trim';
import { soundCutter } from './runner/lipSync';
import { createMixer, createSoundRestorer, discarder } from './runner/mix';
import { inputReader, ownFile, ownUploader } from './runner/own';
import { createRunner } from './runner/runner';
import { createPackages } from './packages/installer';
import { hfBaseUrl } from './packages/hf';
import { tokenStore } from './packages/token';
import { createServices } from './services/service';
import { createRunStats } from './stats';
import { studioClient } from './studio-client';
import { sweepMedia } from './sweep';
import { createThumbs } from './thumbs';

// A config the server cannot start with exits with 78 (EX_CONFIG): systemd does not restart it (see deploy/).
const EX_CONFIG = 78;
// In-flight requests (a proxied event stream never ends by itself) get this long after SIGTERM.
const GRACE_MS = 5000;

const shutdown = new AbortController();

function start() {
  const config = loadConfig(process.env);
  const store = createFlowStore(config.dataDir);
  // The library's pictures: their own flows (one per entry, under <DATA_DIR>/library) and runner, sharing the store
  // and so its locks.
  const pictures = createFlowStore(path.join(config.dataDir, 'library'));
  const studio = studioClient(config.studioUrl, fetch);
  const file = loadServices(config.llmProvidersFile);
  // A Composition's mix runs ffmpeg and ffprobe from the server's own PATH, into <DATA_DIR>/media; an engine's clips
  // and the stills taken from our own clips are saved there too.
  const mediaDir = path.join(config.dataDir, 'media');
  mkdirSync(mediaDir, { recursive: true });
  // An LLM is shown our own stills as they are, and Studio's pictures from Studio.
  // Combines static config providers with user-configured endpoints from Settings (`<DATA_DIR>/llm-settings.json`).
  const llmSettings = createLlmSettings(config.dataDir);
  const llm = llmClient(
    () => {
      const custom = llmSettings.providers();
      const customIds = new Set(custom.map((one) => one.id));
      return [...custom, ...file.llm.filter((one) => !customIds.has(one.id))];
    },
    fetch,
    ownFile(studio.file, mediaDir),
  );
  // The runner gives Studio no work while an LLM loads or a video engine is up; the services ask the runner what it
  // has in Studio.
  const studioBlocked = () => services.studioBlocked();
  // A run on a video engine gets Studio's idle memory released first, as the start did, once Studio is idle.
  const clearForRun = (engineId: string) => services.clearForRun(engineId);
  const comfy = comfyClient(file.video, fetch, mediaDir);
  const media = commandRunner(10_000, process.env['PATH']);
  const mix = createMixer({ studioUrl: config.studioUrl, fetch, mediaDir, run: media });
  const toStudio = ownUploader(studio.upload, mediaDir);
  const frame = createFrameExtractor({ studioUrl: config.studioUrl, fetch, mediaDir, run: media });
  const trim = createTrimmer({ studioUrl: config.studioUrl, fetch, mediaDir, run: media });
  // An engine's run is given its pictures and sound from Studio's files or ours.
  const ltxInput = inputReader(config.studioUrl, fetch, mediaDir);
  const ltxSound = createSoundRestorer({ studioUrl: config.studioUrl, fetch, mediaDir, run: media });
  const ltxCut = soundCutter({ input: ltxInput, run: media, mediaDir });
  // The run statistics are computed again once a run is recorded or a generation deleted.
  const stats = createRunStats({
    stores: [store, pictures],
    presets: async () => Object.fromEntries(Object.entries((await studio.capabilities()).state.presets).map(([id, preset]) => [id, preset.size])),
  });
  const recorded = () => stats.invalidate();
  // The engines' model packages, downloaded into <DATA_DIR>/models; an engine's run loads its active one. A package
  // is changed only while its engine (the family's id) is stopped.
  const tokens = tokenStore(config.dataDir);
  const engineBusy = async (family: string) => {
    const engine = comfy.engines.find((one) => one.id === family);
    if (engine === undefined) return null;
    const service = await services.view(engineService(engine), await comfy.reachable(engine));
    return service === undefined || service.state === 'stopped' || service.state === 'failed' ? null : `${engine.label} is ${service.state}: stop it first`;
  };
  const modelsDir = path.resolve(config.dataDir, 'models');
  const latents = createLatentStore({ dir: path.join(config.dataDir, 'latents'), capBytes: config.latentCacheMaxMb * 1024 ** 2 });
  const tela = createTelaRunner({
    ...(config.telaBin === undefined ? {} : { binary: config.telaBin }),
    ...(config.telaModelsDir === undefined ? {} : { modelsDir: config.telaModelsDir }),
    packagesModelsDir: modelsDir,
    mediaDir,
    latents,
  });
  const packages = createPackages({ modelsDir, hub: { baseUrl: hfBaseUrl, fetch }, tokens, engineBusy });
  const ltxModels = (engineId: string) => packages.models(engineId);
  const runner = createRunner({ recorded, store, studio, llm, comfy, tela, latents, ltxModels, signal: shutdown.signal, studioBlocked, clearForRun, mix, discard: discarder(mediaDir), toStudio, frame, trim, ltxInput, ltxSound, ltxCut });
  const pictureRunner = createRunner({ recorded, store: pictures, studio, signal: shutdown.signal, studioBlocked, named: entryNamed });
  const library = {
    characters: createEntryStore(config.dataDir, 'characters', characterSchema),
    places: createEntryStore(config.dataDir, 'places', placeSchema),
    workshop: createWorkshop(pictures, pictureRunner),
  };
  const runs = {
    runsOn: runner.runsOn,
    cancelRunsOn: runner.cancelRunsOn,
    studioActivity: async (chains?: boolean) => (await runner.studioActivity(chains)) ?? (await pictureRunner.studioActivity(chains)),
  };
  // The LLMs and the video engines are started and stopped together: only one of them fits beside Studio.
  const services = createServices({
    providers: [...llm.providers, ...comfy.engines.map(engineService)],
    reachable: (one) => ('engine' in one ? comfy.reachable(one) : llm.reachable(one)),
    studio,
    runs,
    run: runCommand,
  });
  // The canvas's pictures as small copies, kept in <DATA_DIR>/thumbs: a picture or a clip is downloaded from Studio
  // once (at most 512 MB, in 5 min), and our own files are read where they are.
  const thumbsDir = path.join(config.dataDir, 'thumbs');
  const thumbs = createThumbs({ dir: thumbsDir, mediaDir, download: studioDownload(config.studioUrl, fetch, 5 * 60_000, 512 * 2 ** 20), run: media });
  // Our own files nothing names any more go once a flow or a generation is deleted (see sweep.ts).
  const sweep = (atStart = false) =>
    Promise.all([
      sweepMedia({ dataDir: config.dataDir, mediaDir, thumbsDir, atStart }).then(
        (removed) => removed.length > 0 && console.info(`[media] removed ${removed.length} unused file(s): ${removed.join(', ')}`),
        (error: unknown) => console.error('[media] sweeping the media folder failed:', error),
      ),
      atStart && thumbs.prune(true).catch((error: unknown) => console.error('[thumbs] pruning failed:', error)),
    ]);
  const deleted = () => {
    stats.invalidate();
    void sweep();
  };
  const app = createApp({ ...config, flows: { store, runner, deleted }, library, llm, llmSettings, llmServices: services, comfy, tela, dataDir: config.dataDir, media: { dir: mediaDir, run: media }, thumbs, stats, packages: { packages, tokens } });
  return { config, app, runners: [runner, pictureRunner], sweep, packages };
}

let started: ReturnType<typeof start>;
try {
  started = start();
} catch (error) {
  console.error(`[server] cannot start: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(EX_CONFIG);
}
const { config, app, runners, sweep, packages } = started;

// Before any request: LTX-2.5's ComfyUI does not start without the extra model paths file this writes, and an install
// waits for it.
packages.prepare().catch((error: unknown) => console.error('[packages] preparing the models folder failed:', error));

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

// What a stop left half made goes before any run is picked up again: a stop does not wait for a mix's clean-up.
void sweep(true).then(() => {
  for (const runner of runners) {
    runner.reattach().catch((error: unknown) => console.error('[runner] re-attaching to pending jobs failed:', error));
  }
});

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
