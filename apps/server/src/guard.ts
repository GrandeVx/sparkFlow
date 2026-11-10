import type { MiddlewareHandler } from 'hono';

const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

function parseUrl(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

// Every request must name an allowed host (defeats DNS rebinding). Writes carrying an Origin
// must come from that same host and port; requests without Origin pass (non-browser clients).
export function requestGuard(allowedHosts: readonly string[]): MiddlewareHandler {
  const allowed = new Set(allowedHosts);
  return async (c, next) => {
    const host = parseUrl(`http://${c.req.header('host') ?? new URL(c.req.url).host}`);
    if (host === null || !allowed.has(host.hostname.replace(/^\[|\]$/g, ''))) {
      return c.json({ error: 'Host not allowed' }, 403);
    }
    const origin = c.req.header('origin');
    if (safeMethods.has(c.req.method) || origin === undefined) {
      return next();
    }
    if (parseUrl(origin)?.host !== host.host) {
      return c.json({ error: 'Cross-origin write rejected' }, 403);
    }
    return next();
  };
}
