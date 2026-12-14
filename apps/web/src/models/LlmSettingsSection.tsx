import type { LlmEndpointInput, LlmEndpointView } from '@spark-flow/core';
import { Plus, Save, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useLlmSettings, useSaveLlmSettings } from '../api/llmSettings';
import { useLlmProviders } from '../api/studio';

type Row = {
  id: string;
  label: string;
  baseUrl: string;
  model: string;
  vision: boolean;
  apiKey: string;
  apiKeySet: boolean;
  clearKey: boolean;
};

function makeId(label: string): string {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
  return `${slug || 'llm'}-${Math.random().toString(36).slice(2, 6)}`;
}

const toRows = (list: readonly LlmEndpointView[]): Row[] =>
  list.map((item) => ({
    id: item.id,
    label: item.label,
    baseUrl: item.baseUrl,
    model: item.model,
    vision: item.vision,
    apiKey: '',
    apiKeySet: item.apiKeySet,
    clearKey: false,
  }));

export function LlmSettingsSection() {
  const { data: saved, isLoading } = useLlmSettings();
  const providers = useLlmProviders();
  const save = useSaveLlmSettings();
  const [draft, setDraft] = useState<Row[] | null>(null);
  const rows = draft ?? (saved ? toRows(saved) : []);
  const dirty = draft !== null;

  const update = (index: number, patch: Partial<Row>) => {
    setDraft((prev) => (prev ?? rows).map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };

  const addRow = () => {
    setDraft((prev) => [
      ...(prev ?? rows),
      {
        id: makeId('custom'),
        label: 'Local LLM',
        baseUrl: 'http://127.0.0.1:11434',
        model: 'qwen2.5:14b',
        vision: false,
        apiKey: '',
        apiKeySet: false,
        clearKey: false,
      },
    ]);
  };

  const removeRow = (index: number) => {
    setDraft((prev) => (prev ?? rows).filter((_, i) => i !== index));
  };

  const onSave = async () => {
    const payload: LlmEndpointInput[] = rows.map((row) => ({
      id: row.id,
      label: row.label.trim(),
      baseUrl: row.baseUrl.trim(),
      model: row.model.trim(),
      vision: row.vision,
      ...(row.clearKey ? { apiKey: '' } : row.apiKey.trim() !== '' ? { apiKey: row.apiKey.trim() } : {}),
    }));
    await save.mutateAsync(payload);
    setDraft(null);
  };

  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h2 className="text-[17px] font-medium text-fg">LLM Endpoints (OpenAI-Compatible)</h2>
          <p className="text-[13px] text-fg-subtle">
            Configure any local or remote OpenAI-compatible server (Ollama, vLLM, llama.cpp, OpenRouter, OpenAI). Base URL should end before <code className="text-xs">/v1</code>.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={addRow}
            className="flex h-9 items-center gap-1.5 rounded-lg border border-line bg-canvas px-3 text-xs font-medium text-fg hover:bg-hover"
          >
            <Plus className="size-3.5" />
            Add endpoint
          </button>
          <button
            type="button"
            disabled={!dirty || save.isPending}
            onClick={() => void onSave()}
            className="flex h-9 items-center gap-1.5 rounded-lg bg-fg px-3.5 text-xs font-medium text-canvas hover:opacity-90 disabled:opacity-40"
          >
            <Save className="size-3.5" />
            {save.isPending ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>

      {save.error && <p className="text-xs text-danger">{save.error.message}</p>}
      {save.isSuccess && !dirty && <p className="text-xs text-fg-muted">Saved. LLM nodes pick up changes immediately.</p>}

      {isLoading ? (
        <p className="text-sm text-fg-subtle">Loading endpoints…</p>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-fg-subtle">
          No custom LLM endpoints configured yet. Click <strong>Add endpoint</strong> to connect Ollama, vLLM, or any OpenAI-compatible API.
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {rows.map((row, index) => {
            const live = providers?.find((p) => p.id === row.id);
            return (
              <div key={row.id} className="rounded-xl border border-line bg-surface p-4">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs">
                    <span className={`size-2 rounded-full ${live?.reachable ? 'bg-emerald-500' : 'bg-fg-subtle/40'}`} />
                    <span className="font-medium text-fg">{row.label || 'Untitled endpoint'}</span>
                    <span className="text-fg-subtle">
                      {live === undefined ? 'Unsaved' : live.reachable ? 'Reachable' : 'Unreachable'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeRow(index)}
                    className="rounded-md p-1.5 text-fg-muted hover:bg-hover hover:text-danger"
                    title="Remove endpoint"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <label className="flex flex-col gap-1">
                    <span className="text-fg-muted">Label</span>
                    <input
                      type="text"
                      value={row.label}
                      onChange={(e) => update(index, { label: e.target.value })}
                      placeholder="e.g. Ollama Qwen"
                      className="h-9 rounded-lg border border-line bg-canvas px-2.5 text-fg outline-none focus-visible:ring-2 focus-visible:ring-focus"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-fg-muted">Base URL (without /v1)</span>
                    <input
                      type="url"
                      value={row.baseUrl}
                      onChange={(e) => update(index, { baseUrl: e.target.value })}
                      placeholder="http://127.0.0.1:11434"
                      className="h-9 rounded-lg border border-line bg-canvas px-2.5 font-mono text-fg outline-none focus-visible:ring-2 focus-visible:ring-focus"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-fg-muted">Model ID</span>
                    <input
                      type="text"
                      value={row.model}
                      onChange={(e) => update(index, { model: e.target.value })}
                      placeholder="qwen2.5:14b"
                      className="h-9 rounded-lg border border-line bg-canvas px-2.5 font-mono text-fg outline-none focus-visible:ring-2 focus-visible:ring-focus"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-fg-muted">API Key (optional)</span>
                    <input
                      type="password"
                      value={row.apiKey}
                      onChange={(e) => update(index, { apiKey: e.target.value, clearKey: false })}
                      placeholder={row.apiKeySet && !row.clearKey ? '•••••••• (saved)' : 'Leave empty if local'}
                      className="h-9 rounded-lg border border-line bg-canvas px-2.5 font-mono text-fg outline-none focus-visible:ring-2 focus-visible:ring-focus"
                    />
                  </label>
                </div>

                <div className="mt-3 flex items-center justify-between text-xs">
                  <label className="flex items-center gap-2 text-fg-muted">
                    <input
                      type="checkbox"
                      checked={row.vision}
                      onChange={(e) => update(index, { vision: e.target.checked })}
                      className="rounded border-line"
                    />
                    Supports vision (image inputs)
                  </label>
                  {row.apiKeySet && !row.clearKey && (
                    <button
                      type="button"
                      onClick={() => update(index, { apiKey: '', clearKey: true })}
                      className="text-fg-subtle hover:text-danger"
                    >
                      Clear saved key
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
