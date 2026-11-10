import { studioStateSchema } from '@spark-flow/core';
import type { Context } from 'hono';
import pkg from '../package.json' with { type: 'json' };

type StudioHealth = { reachable: true; version: string } | { reachable: false; error: string };

async function checkStudio(studioUrl: string, fetchFn: typeof fetch): Promise<StudioHealth> {
  try {
    const res = await fetchFn(`${studioUrl}/api/state`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) {
      return { reachable: false, error: `Studio answered ${res.status}` };
    }
    const state = studioStateSchema.parse(await res.json());
    return { reachable: true, version: state.version };
  } catch (error) {
    console.error('[health] Studio check failed:', error);
    return { reachable: false, error: 'Studio is unreachable or answered unexpectedly' };
  }
}

export function health(studioUrl: string, fetchFn: typeof fetch) {
  return async (c: Context): Promise<Response> =>
    c.json({ version: pkg.version, studio: await checkStudio(studioUrl, fetchFn) });
}
