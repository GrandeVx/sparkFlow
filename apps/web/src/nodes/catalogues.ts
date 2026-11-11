import { upscaleMethods, type Capabilities, type Catalogue, type LlmProviderView, type ParamSpec, type VideoEngineView } from '@spark-flow/core';

// The model pickers of Music and LLM nodes: Studio's song engines and the server's LLMs. Those that cannot run now
// are listed, marked, and cannot be picked.

export function engineCatalogue(caps: Capabilities): Catalogue | null {
  const music = caps.music;
  if (music === undefined) return null;
  const entries = Object.entries(music.engines)
    .map(([id, engine]) => ({
      id,
      label: music.engine_names[id] ?? id,
      available: engine.available,
      installed: engine.available,
      ...(engine.available ? {} : { why: engine.why || 'Not available' }),
      tags: [],
    }))
    .toSorted((a, b) => Number(b.id === music.engine) - Number(a.id === music.engine));
  return { param: 'engine', entries, tags: [] };
}

// An Upscale node's methods; one Studio cannot run says why in its own words.
export function upscaleCatalogue(caps: Capabilities): Catalogue {
  const entries = upscaleMethods(caps).map(({ id, label, note, ready, why }) => ({
    id,
    label,
    note,
    available: ready,
    installed: ready,
    ...(ready ? {} : { why }),
    tags: [],
  }));
  return { param: 'backend', entries, tags: [] };
}

export function providerSpec(providers: readonly LlmProviderView[]): ParamSpec {
  return { options: providers.map((one) => ({ value: one.id, label: one.label })), default: providers[0]?.id ?? null };
}

export function providerCatalogue(providers: readonly LlmProviderView[]): Catalogue {
  const entries = providers.map((one) => ({
    id: one.id,
    label: one.label,
    note: one.model,
    available: one.reachable,
    installed: true,
    ...(one.reachable ? {} : { why: 'Not running' }),
    tags: one.vision ? ['Takes images'] : [],
  }));
  return { param: 'provider', entries, tags: [...new Set(entries.flatMap((entry) => entry.tags))] };
}

// A Video node's engines: Studio's, then the server's own (LTX-2.5). One of ours can be chosen while it is not running,
// so the node can offer to start it; its note says what it cannot do yet.
export function withEngines(studio: Catalogue | null, engines: readonly VideoEngineView[]): Catalogue | null {
  if (engines.length === 0) return studio;
  const states = { stopped: 'Not running', starting: 'Starting', stopping: 'Stopping', failed: 'Failed', running: undefined };
  const entries = engines.map((one) => {
    const why = one.reachable ? undefined : states[one.service.state] ?? 'Not running';
    return {
      id: one.id,
      label: one.label,
      note: 'Text to video with sound, on its own ComfyUI. No first or last frame, references or looks yet.',
      available: true,
      installed: true,
      ...(why === undefined ? {} : { why }),
      tags: [one.label, 'Installed'],
    };
  });
  const all = [...(studio?.entries ?? []), ...entries];
  return { param: 'quality', entries: all, tags: [...new Set(all.flatMap((entry) => entry.tags))] };
}
