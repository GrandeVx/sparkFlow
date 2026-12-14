import {
  telaQuantModes,
  telaRefinePresets,
  type DraftSession,
  type TelaQuant,
  type TelaRefinePreset,
} from '@spark-flow/core';
import { Check, Sparkles, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { approveTelaDraft, discardTelaDraft, refineTelaDraft } from '../api/tela';
import { nextRequest, useCanvas } from '../canvas/store';
import { fetchFlow } from '../api/flows';

const quantLabels: Record<TelaQuant, string> = {
  w4a8: 'W4A8 (0s swap)',
  int8: 'INT8',
  bf16: 'BF16',
};

const mb = (bytes: number) => `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;

export function DraftReviewPanel({ nodeId, draft }: { nodeId: string; draft: DraftSession }) {
  const flowId = useCanvas((state) => state.meta?.id);
  const synced = useCanvas((state) => state.synced);
  const [preset, setPreset] = useState<TelaRefinePreset>('balanced');
  const [targetQuant, setTargetQuant] = useState<TelaQuant>(draft.draftQuant);
  const [busy, setBusy] = useState<'refine' | 'approve' | 'discard' | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (flowId === undefined) return null;

  const refresh = async () => {
    const seq = nextRequest();
    const fresh = await fetchFlow(flowId);
    synced(fresh, seq);
  };

  const onRefine = async () => {
    setBusy('refine');
    setError(null);
    try {
      const chosen = telaRefinePresets[preset];
      await refineTelaDraft(flowId, nodeId, {
        draftId: draft.id,
        resumeT: chosen.resumeT,
        targetQuant,
        totalSteps: chosen.totalSteps,
      });
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const onApprove = async () => {
    setBusy('approve');
    setError(null);
    try {
      const seq = nextRequest();
      const fresh = await approveTelaDraft(flowId, nodeId);
      synced(fresh, seq);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const onDiscard = async () => {
    setBusy('discard');
    setError(null);
    try {
      await discardTelaDraft(flowId, nodeId);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="nodrag border-t border-line bg-raised/60 px-3.5 py-2.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 font-medium text-fg">
          <Sparkles className="size-3.5 text-fg-muted" strokeWidth={1.75} />
          Draft preview ready
        </span>
        <span className="tabular-nums text-fg-subtle">
          {draft.draftQuant.toUpperCase()} · x0 latent {mb(draft.latentBytes)}
        </span>
      </div>

      <div className="mt-2 grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1">
          <span className="text-[11px] text-fg-subtle">Refine strength</span>
          <select
            value={preset}
            disabled={busy !== null}
            onChange={(event) => setPreset(event.target.value as TelaRefinePreset)}
            className="rounded-md border border-line bg-canvas px-2 py-1 text-xs text-fg outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            {(Object.entries(telaRefinePresets) as [TelaRefinePreset, (typeof telaRefinePresets)[TelaRefinePreset]][]).map(([id, info]) => (
              <option key={id} value={id}>
                {info.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-[11px] text-fg-subtle">Target precision</span>
          <select
            value={targetQuant}
            disabled={busy !== null}
            onChange={(event) => setTargetQuant(event.target.value as TelaQuant)}
            className="rounded-md border border-line bg-canvas px-2 py-1 text-xs text-fg outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            {telaQuantModes.map((q) => (
              <option key={q} value={q}>
                {quantLabels[q]}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="mt-2.5 flex items-center gap-1.5">
        <button
          type="button"
          disabled={busy !== null}
          onClick={onRefine}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-md bg-fg px-2.5 py-1.5 text-xs font-medium text-canvas transition hover:opacity-90 disabled:opacity-50"
        >
          <Sparkles className="size-3.5" strokeWidth={1.75} />
          {busy === 'refine' ? 'Starting refine…' : 'Refine to Production'}
        </button>
        <button
          type="button"
          disabled={busy !== null}
          onClick={onApprove}
          title="Keep this draft as final and free its x0 latent"
          className="flex items-center gap-1 rounded-md border border-line bg-canvas px-2.5 py-1.5 text-xs font-medium text-fg transition hover:bg-hover disabled:opacity-50"
        >
          <Check className="size-3.5" strokeWidth={1.75} />
          {busy === 'approve' ? '…' : 'Approve'}
        </button>
        <button
          type="button"
          disabled={busy !== null}
          onClick={onDiscard}
          title="Discard draft session and free x0 latent"
          className="flex items-center justify-center rounded-md border border-line bg-canvas p-1.5 text-fg-muted transition hover:bg-hover hover:text-danger disabled:opacity-50"
        >
          <Trash2 className="size-3.5" strokeWidth={1.75} />
        </button>
      </div>

      {error && <p className="mt-1.5 text-[11px] text-danger">{error}</p>}
    </div>
  );
}
