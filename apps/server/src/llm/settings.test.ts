import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createLlmSettings } from './settings';

describe('createLlmSettings', () => {
  const temps: string[] = [];
  afterEach(async () => {
    await Promise.all(temps.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it('saves, reloads, preserves existing apiKey, and clears apiKey', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'spark-llm-settings-'));
    temps.push(dir);
    const store = createLlmSettings(dir);
    expect(store.view()).toEqual([]);

    const saved = await store.save([
      { id: 'ollama', label: 'Ollama', baseUrl: 'http://127.0.0.1:11434', model: 'qwen2.5:14b', vision: false, apiKey: 'sk-secret' },
    ]);
    expect(saved).toEqual([
      { id: 'ollama', label: 'Ollama', baseUrl: 'http://127.0.0.1:11434', model: 'qwen2.5:14b', vision: false, apiKeySet: true },
    ]);
    expect(store.providers()[0]?.apiKey).toBe('sk-secret');

    // Updating without apiKey preserves the existing secret
    await store.save([
      { id: 'ollama', label: 'Ollama Local', baseUrl: 'http://127.0.0.1:11434', model: 'qwen2.5:32b', vision: true },
    ]);
    expect(store.providers()[0]?.apiKey).toBe('sk-secret');

    // Reloading from disk reads the saved provider
    const reloaded = createLlmSettings(dir);
    expect(reloaded.providers()[0]?.model).toBe('qwen2.5:32b');
    expect(reloaded.providers()[0]?.apiKey).toBe('sk-secret');

    // Empty apiKey clears it
    const cleared = await reloaded.save([
      { id: 'ollama', label: 'Ollama Local', baseUrl: 'http://127.0.0.1:11434', model: 'qwen2.5:32b', vision: true, apiKey: '' },
    ]);
    expect(cleared[0]?.apiKeySet).toBe(false);
    expect(reloaded.providers()[0]?.apiKey).toBeUndefined();
  });
});
