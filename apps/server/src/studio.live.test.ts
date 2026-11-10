import { studioStateSchema } from '@spark-flow/core';
import { describe, expect, it } from 'vitest';
import { createApp } from './app';
import { loadConfig } from './config';

// Read-only GETs against the real Studio. Run with STUDIO_LIVE=1.
describe.skipIf(process.env.STUDIO_LIVE !== '1')('live Studio', () => {
  const app = createApp(loadConfig(process.env));

  it('GET /api/state parses with the core schema', async () => {
    const res = await app.request('/api/state');
    expect(res.status).toBe(200);
    const state = studioStateSchema.parse(await res.json());
    expect(state.version).not.toBe('');
  });

  it('GET /api/events yields a telemetry event within 10 s', async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const res = await app.request('/api/events', { signal: controller.signal });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/event-stream');
      const reader = res.body?.pipeThrough(new TextDecoderStream()).getReader();
      let text = '';
      while (reader && !/^event: ?telemetry$/m.test(text)) {
        const { value, done } = await reader.read();
        if (done) break;
        text += value;
      }
      await reader?.cancel();
      expect(text).toMatch(/^event: ?telemetry$/m);
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }, 15_000);
});
