import {
  llmEndpointsInputSchema,
  llmProvidersSchema,
  type LlmEndpointInput,
  type LlmEndpointView,
  type LlmProvider,
} from '@spark-flow/core';
import { readFileSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

export type LlmSettingsStore = {
  providers(): readonly LlmProvider[];
  view(): LlmEndpointView[];
  save(items: readonly LlmEndpointInput[]): Promise<LlmEndpointView[]>;
};

export function createLlmSettings(dataDir: string): LlmSettingsStore {
  const file = path.join(path.resolve(dataDir), 'llm-settings.json');
  let stored: LlmProvider[] = loadSync(file);

  function loadSync(target: string): LlmProvider[] {
    try {
      const raw = JSON.parse(readFileSync(target, 'utf8'));
      const parsed = llmProvidersSchema.safeParse(raw);
      return parsed.success ? parsed.data : [];
    } catch {
      return [];
    }
  }

  const toView = (list: readonly LlmProvider[]): LlmEndpointView[] =>
    list.map(({ id, label, baseUrl, model, vision, apiKey }) => ({
      id,
      label,
      baseUrl,
      model,
      vision,
      apiKeySet: apiKey !== undefined && apiKey !== '',
    }));

  return {
    providers: () => stored,
    view: () => toView(stored),
    async save(items) {
      const validated = llmEndpointsInputSchema.parse(items);
      const prevById = new Map(stored.map((one) => [one.id, one]));
      const next: LlmProvider[] = validated.map((item) => {
        const existingKey = prevById.get(item.id)?.apiKey;
        const resolvedKey =
          item.apiKey === undefined ? existingKey : item.apiKey.trim() === '' ? undefined : item.apiKey.trim();
        return {
          id: item.id,
          label: item.label,
          baseUrl: item.baseUrl,
          model: item.model,
          vision: item.vision,
          ...(resolvedKey === undefined ? {} : { apiKey: resolvedKey }),
        };
      });
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(`${file}.tmp`, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
      await rename(`${file}.tmp`, file);
      stored = next;
      return toView(stored);
    },
  };
}
