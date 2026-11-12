import { referenceStats, runsOf, statsOf, type FactsContext, type Flow, type StatsResponse } from '@spark-flow/core';
import type { Context } from 'hono';
import type { FlowStore } from './flows/store';

export type RunStats = {
  get(): Promise<StatsResponse>;
  // Drops what was computed: a generation was written or deleted.
  invalidate(): void;
};

type Options = {
  // Every store of flows whose runs count: the flows and the library's.
  stores: readonly FlowStore[];
  // The sizes of Studio's named presets, for clips that name one; undefined when Studio cannot say.
  presets: () => Promise<FactsContext['presets']>;
  // Computed again after this long anyway, for changes no one reports.
  maxAgeMs?: number;
};

// The run statistics over every stored flow, computed once until a write changes them. Studio's presets are read
// until one read succeeds; without them, clips on a named size are grouped by its name.
export function createRunStats({ stores, presets, maxAgeMs = 5 * 60_000 }: Options): RunStats {
  let cached: { at: number; stats: Promise<StatsResponse> } | null = null;
  let sizes: FactsContext['presets'];
  const reference = referenceStats();

  async function compute(): Promise<StatsResponse> {
    sizes ??= await presets().catch((error: unknown) => {
      console.error("[stats] reading Studio's presets failed:", error);
      return undefined;
    });
    const flows = (
      await Promise.all(stores.map(async (store) => Promise.all((await store.list()).map((summary) => store.get(summary.id)))))
    ).flat().filter((flow): flow is Flow => flow !== null);
    return { runs: statsOf(runsOf(flows, sizes)), reference, at: new Date().toISOString() };
  }

  return {
    get() {
      if (cached === null || Date.now() - cached.at > maxAgeMs) {
        const stats = compute();
        const entry = { at: Date.now(), stats };
        cached = entry;
        // A failed computation is not kept.
        stats.catch(() => {
          if (cached === entry) cached = null;
        });
      }
      return cached.stats;
    },
    invalidate() {
      cached = null;
    },
  };
}

// `GET /app-api/stats`.
export const statsRoute = (stats: RunStats) => async (c: Context) => c.json(await stats.get());
