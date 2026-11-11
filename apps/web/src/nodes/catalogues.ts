import { upscaleMethods, type Capabilities, type Catalogue, type LlmProviderView, type ParamSpec } from '@spark-flow/core';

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
    ...(ready ? {} : { why: why || 'Not installed' }),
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
