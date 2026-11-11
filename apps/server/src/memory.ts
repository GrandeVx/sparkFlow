import type { Context } from 'hono';

// `POST /app-api/memory/release`: asks Studio to give back what its idle modules hold (app/server.py
// memory_release()). A fixed request: an empty body naming no modules, so Studio releases every idle one and keeps
// what a running job uses; nothing the browser sends (body, query) reaches Studio.
export function memoryRelease(studioUrl: string, fetchFn: typeof fetch) {
  return async (c: Context): Promise<Response> => {
    try {
      const res = await fetchFn(`${studioUrl}/api/memory/release`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
        signal: AbortSignal.timeout(60_000),
      });
      if (res.ok) return c.body(null, 204);
      console.error(`[memory] Studio answered the release with ${res.status}: ${(await res.text()).slice(0, 300)}`);
      return c.json({ error: `Studio refused the release (${res.status})` }, 502);
    } catch (error) {
      console.error('[memory] the release did not reach Studio:', error);
      return c.json({ error: 'Studio is unreachable' }, 502);
    }
  };
}
