import { characterSchema, placeSchema, type Character, type LlmProvider, type Place } from '@spark-flow/core';
import { Hono } from 'hono';
import { studioRoutes } from './allowlist';
import type { ComfyClient } from './engines/comfy';
import { engineRoutes, type EngineService } from './engines/routes';
import type { TelaRunner } from './engines/tela';
import { telaRoutes } from './engines/telaRoutes';
import { flowRoutes } from './flows/routes';
import type { FlowStore } from './flows/store';
import { requestGuard } from './guard';
import { health } from './health';
import type { CommandRunner } from './llm/command';
import { mediaFiles, mediaProbe, mediaUpload } from './media';
import { libraryRoutes } from './library/routes';
import type { EntryStore } from './library/store';
import type { Workshop } from './library/workshop';
import type { LlmClient } from './llm/client';
import { llmRoutes } from './llm/routes';
import type { LlmSettingsStore } from './llm/settings';
import { memoryRelease } from './memory';
import type { Packages } from './packages/installer';
import { packageRoutes, tokenRoutes } from './packages/routes';
import type { TokenStore } from './packages/token';
import { studioProxy } from './proxy';
import type { Runner } from './runner/runner';
import type { Services } from './services/service';
import { statsRoute, type RunStats } from './stats';
import { webApp } from './static';
import { systemRoutes } from './system';
import { thumbRoute, type Thumbs } from './thumbs';

type AppOptions = {
  studioUrl: string;
  allowedHosts: readonly string[];
  fetch?: typeof fetch;
  // Flow storage and the runner; left out by tests of the proxy alone.
  // `deleted`: told when a flow or a generation is deleted.
  flows?: { store: FlowStore; runner: Runner; deleted?: () => void };
  // The library of characters and places, and the making of their pictures.
  library?: { characters: EntryStore<Character>; places: EntryStore<Place>; workshop: Workshop };
  llm?: LlmClient;
  // User-configured OpenAI-compatible LLM endpoints, persisted in `<DATA_DIR>/llm-settings.json`.
  llmSettings?: LlmSettingsStore;
  // Standalone host storage/memory status at `/app-api/system/status`.
  dataDir?: string;
  // Starts and stops the LLM services that have commands, and the video engines.
  llmServices?: Services<LlmProvider | EngineService>;
  // The video engines (LTX-2.5), listed and started at /app-api/engines.
  comfy?: ComfyClient;
  // Native C++/CUDA Tela H3 runner, status and live job progress at /app-api/tela.
  tela?: TelaRunner;
  // The built web app, served for every path that is not the API's; none in dev, where Vite serves it.
  webDir?: string | undefined;
  // Our own files (a mixed Composition, an engine's clip), served at /app-api/media/<name>, and what ffprobe says of
  // one at /app-api/media/<name>/probe (`run` runs it).
  media?: { dir: string; run: CommandRunner };
  // Small WebP copies of pictures and of clips' first frames, at /app-api/thumbs (see thumbs.ts).
  thumbs?: Thumbs;
  // How long runs took, at /app-api/stats.
  stats?: RunStats;
  // The engines' model packages, at /app-api/packages, and the Hugging Face token they download with, at
  // /app-api/hf-token.
  packages?: { packages: Packages; tokens: TokenStore };
};

export function createApp({ studioUrl, allowedHosts, fetch: fetchFn = fetch, flows, library, llm, llmSettings, llmServices, comfy, tela, dataDir, webDir, media, thumbs, stats, packages }: AppOptions): Hono {
  const app = new Hono();
  app.use(requestGuard(allowedHosts));
  app.get('/health', health(studioUrl, fetchFn));
  if (flows) app.route('/app-api/flows', flowRoutes(flows.store, flows.runner, flows.deleted));
  if (library) {
    app.route('/app-api/characters', libraryRoutes('character', library.characters, characterSchema, library.workshop));
    app.route('/app-api/places', libraryRoutes('place', library.places, placeSchema, library.workshop));
  }
  if (llm) app.route('/app-api/llm', llmRoutes(llm, llmServices, llmSettings));
  if (comfy && llmServices) app.route('/app-api/engines', engineRoutes(comfy, llmServices));
  if (tela !== undefined) app.route('/app-api/tela', telaRoutes(tela));
  if (dataDir !== undefined) app.route('/app-api/system', systemRoutes(dataDir));
  app.post('/app-api/memory/release', memoryRelease(studioUrl, fetchFn));
  if (media !== undefined) {
    app.post('/app-api/media/upload', mediaUpload(media.dir));
    app.get('/app-api/media/:name', mediaFiles(media.dir));
    app.get('/app-api/media/:name/probe', mediaProbe(media.dir, media.run));
  }

  if (thumbs !== undefined) app.get('/app-api/thumbs', thumbRoute(thumbs));
  if (stats !== undefined) app.get('/app-api/stats', statsRoute(stats));
  if (packages !== undefined) {
    app.route('/app-api/packages', packageRoutes(packages.packages));
    app.route('/app-api/hf-token', tokenRoutes(packages.tokens));
  }

  const forward = studioProxy(studioUrl, fetchFn);
  for (const route of studioRoutes) {
    app.on(route.method, route.path, forward);
  }
  if (webDir !== undefined) app.get('*', webApp(webDir));

  app.notFound((c) => c.json({ error: 'Not found' }, 404));
  app.onError((error, c) => {
    console.error(`[server] ${c.req.method} ${c.req.path} failed:`, error);
    return c.json({ error: 'Internal server error' }, 500);
  });
  return app;
}
