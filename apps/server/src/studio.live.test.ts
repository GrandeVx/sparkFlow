import { lookRecipes, studioLoraGroupsSchema, studioLoraSchema, studioLorasSchema, studioRenderStateSchema, studioStateSchema } from '@spark-flow/core';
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

  it('GET /api/loras parses every recipe, and offers looks for a clip', async () => {
    const res = await app.request('/api/loras');
    expect(res.status).toBe(200);
    const raw: unknown = await res.json();
    const loras = studioLorasSchema.parse(raw);
    // None is dropped as unreadable.
    expect(Array.isArray(raw) && loras.length === raw.length).toBe(true);
    expect(loras.every((one) => studioLoraSchema.safeParse(one).success)).toBe(true);
    const state = studioRenderStateSchema.parse(await (await app.request('/api/state')).json());
    const groups = studioLoraGroupsSchema.parse(await (await app.request('/api/loras/groups')).json());
    expect(groups.length).toBeGreaterThan(0);
    const offered = lookRecipes({ state, edit: { ready: true, why: '', models: [], pictures: 0, base: false }, loras });
    expect(offered.every((one) => (one.target ?? 'video') === 'video' && ['text', 'first-last'].includes(one.needs))).toBe(true);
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
