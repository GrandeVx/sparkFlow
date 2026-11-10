import type { Context } from 'hono';
import { proxy } from 'hono/proxy';

// Only these request headers reach Studio. Browser context (Origin, Cookie, Host, Sec-Fetch-*),
// credentials, X-Forwarded-* and Expect never do. Accept-Encoding is left to fetch, which decodes.
const forwardedRequestHeaders = [
  'accept',
  'content-type',
  'content-length',
  'range',
  'if-range',
  'if-none-match',
  'if-modified-since',
  'last-event-id',
];

function pick(incoming: Headers): Headers {
  return new Headers(
    forwardedRequestHeaders.flatMap((name) => {
      const value = incoming.get(name);
      return value === null ? [] : [[name, value] as [string, string]];
    }),
  );
}

function responseHeaders(upstream: Headers, isFile: boolean): Headers {
  const headers = new Headers(
    [...upstream].filter(([name]) => name !== 'set-cookie' && !name.startsWith('access-control-')),
  );
  // A stored HTML/SVG opened from /files must not run script on our origin; media still plays.
  if (isFile) headers.set('content-security-policy', 'sandbox');
  return headers;
}

export function studioProxy(studioUrl: string, fetchFn: typeof fetch) {
  return async (c: Context): Promise<Response> => {
    const url = new URL(c.req.url);
    const target = `${studioUrl}${url.pathname}${url.search}`;
    try {
      // Bodies stream in both directions; status and Studio's error bodies pass through.
      const res = await proxy(target, {
        raw: c.req.raw,
        headers: pick(c.req.raw.headers),
        redirect: 'manual',
        customFetch: fetchFn,
      });
      return new Response(res.body, {
        status: res.status,
        statusText: res.statusText,
        headers: responseHeaders(res.headers, url.pathname.startsWith('/files/')),
      });
    } catch (error) {
      if (c.req.raw.signal.aborted) {
        // The client went away; nobody reads this response.
        return new Response(null, { status: 499 });
      }
      console.error(`[proxy] ${c.req.method} ${target} failed:`, error);
      return c.json({ error: 'Studio is unreachable' }, 502);
    }
  };
}
