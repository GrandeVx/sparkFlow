import { factsOf, modelChips, type PackageView, type TelaVariant } from '@spark-flow/core';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { usePackageAction, usePackages, type PackageAction } from '../api/packages';
import { useTelaStatus } from '../api/tela';
import { Confirm } from '../ui/Confirm';
import { Detail, ModelCard, primaryButton, secondaryButton, StateDot } from './ModelCard';

const names: Record<TelaVariant, string> = {
  codecs: 'H3 Shared Codecs (Required Once)',
  'fl2va-int4': 'MiniMax-H3 FL2VA (INT4 W4A8)',
  'fl2va-int8': 'MiniMax-H3 FL2VA (INT8 ConvRot)',
  'fl2va-bf16': 'MiniMax-H3 FL2VA (BF16 Reference)',
  'ref2va-int4': 'MiniMax-H3 Ref2VA (INT4 W4A8)',
  'image-int4': 'MiniMax-H3 Image (INT4 W4A8)',
};

const variantFileHint: Record<TelaVariant, string> = {
  codecs: '',
  'fl2va-int4': 'fl2va-int4',
  'fl2va-int8': 'fl2va_pruned_int8',
  'fl2va-bf16': 'fl2va_pruned_bf16',
  'ref2va-int4': 'ref2va-int4',
  'image-int4': 'image-int4',
};

const gb = (bytes: number) => `${bytes >= 1e10 ? Math.round(bytes / 1e9) : Math.round(bytes / 1e8) / 10} GB`;
const mb = (bytes: number) => `${Math.round(bytes / 1024 ** 2)} MB`;

type Asking = { action: PackageAction; title: string; detail: string; verb: string; danger: boolean };

function Progress({ done, total }: { done: number; total: number }) {
  const pct = total > 0 ? Math.min(100, (done / total) * 100) : 0;
  return (
    <div role="status" className="text-xs text-fg-muted">
      <div className="h-1 overflow-hidden rounded-full bg-raised">
        <div className="h-full rounded-full bg-fg-muted transition-[width]" style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-1.5 tabular-nums">
        {Math.floor(pct)}% · {gb(done)} of {gb(total)}
      </p>
    </div>
  );
}

function TelaCard({
  variant,
  pkg,
  detectedOnHost,
  available,
  freeGb,
}: {
  variant: TelaVariant;
  pkg: PackageView | undefined;
  detectedOnHost: boolean;
  available: boolean;
  freeGb: number | undefined;
}) {
  const facts = factsOf('tela', variant);
  const act = usePackageAction();
  const [asking, setAsking] = useState<Asking | null>(null);
  const size = pkg?.sizeBytes == null ? undefined : gb(pkg.sizeBytes);
  const run = (action: PackageAction) => pkg && act.mutate({ id: pkg.id, action });
  const installed = pkg?.state === 'installed' || detectedOnHost;

  const askInstall = () =>
    setAsking({
      action: 'install',
      title: `Install ${pkg?.label ?? names[variant]}?`,
      detail: `${size ? `Downloads ~${size} from Hugging Face (ungated, no token needed)` : 'Downloads from Hugging Face'}${freeGb === undefined ? '' : `, with ${Math.round(freeGb)} GB free on disk`}.`,
      verb: 'Install',
      danger: false,
    });
  const askDelete = () =>
    setAsking({
      action: 'delete',
      title: `Delete ${pkg?.label ?? names[variant]}?`,
      detail: `Frees ${size ?? 'its space'} in Spark Flow's models folder.`,
      verb: 'Delete',
      danger: true,
    });

  const state = !available || pkg === undefined
    ? { tone: 'off' as const, text: 'Package installer unavailable' }
    : pkg.state === 'installing'
      ? { tone: 'on' as const, text: 'Downloading' }
      : installed
        ? {
            tone: 'on' as const,
            text: [
              detectedOnHost && pkg.state !== 'installed' ? 'Detected on Spark' : 'Installed',
              size,
              pkg.active ? 'active' : undefined,
            ]
              .filter(Boolean)
              .join(' · '),
          }
        : pkg.state === 'failed'
          ? { tone: 'warn' as const, text: 'Download failed' }
          : { tone: 'off' as const, text: ['Not installed', size, 'no token needed'].filter(Boolean).join(' · ') };

  const action =
    pkg === undefined || !available ? null : pkg.state === 'installing' ? (
      <button type="button" disabled={act.isPending} onClick={() => run('cancel')} className={secondaryButton}>
        Cancel
      </button>
    ) : installed ? (
      pkg.state === 'installed' && !pkg.active ? (
        <button type="button" disabled={act.isPending} onClick={() => run('activate')} className={secondaryButton}>
          Use this one
        </button>
      ) : null
    ) : (
      <button type="button" disabled={act.isPending} onClick={askInstall} className={primaryButton}>
        {pkg.state === 'failed' ? 'Try again' : 'Install'}
      </button>
    );

  const error = act.error?.message ?? (pkg?.state === 'failed' ? pkg.error : null);
  return (
    <>
      <ModelCard
        title={names[variant]}
        tag={variant === 'fl2va-int4' ? 'Recommended' : undefined}
        publisher={pkg?.repo.split('/')[0] || facts?.publisher}
        description={facts?.description}
        image={facts?.image}
        tint={variant === 'image-int4' ? 'image' : 'video'}
        chips={modelChips('tela', variant, undefined, { max: 5 })}
        state={
          <span className="flex items-center truncate" title={state.text}>
            <StateDot tone={state.tone} />
            <span className="truncate">{state.text}</span>
          </span>
        }
        action={action}
        live={
          pkg?.state === 'installing' || error ? (
            <>
              {pkg?.state === 'installing' && pkg.downloaded && <Progress done={pkg.downloaded.done} total={pkg.downloaded.total} />}
              {error && <p className="text-xs text-danger">{error}</p>}
            </>
          ) : undefined
        }
        details={
          pkg && (
            <>
              <Detail label="Source">
                <a
                  href={`https://huggingface.co/${pkg.repo}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs text-fg-muted underline decoration-line underline-offset-2 hover:text-fg"
                >
                  {pkg.repo}
                </a>
              </Detail>
              <Detail label="Licence">
                <span className="text-xs text-fg-muted">{pkg.licence}</span>
              </Detail>
              {pkg.state === 'installed' && !pkg.active && (
                <div className="pt-1">
                  <button type="button" disabled={act.isPending} onClick={askDelete} className="text-xs text-danger hover:underline">
                    Delete downloaded weights
                  </button>
                </div>
              )}
            </>
          )
        }
      />
      {asking &&
        createPortal(
          <Confirm
            title={asking.title}
            detail={asking.detail}
            action={asking.verb}
            danger={asking.danger}
            busy={act.isPending}
            onConfirm={() => {
              const a = asking.action;
              setAsking(null);
              run(a);
            }}
            onCancel={() => setAsking(null)}
          />,
          document.body,
        )}
    </>
  );
}

export function TelaSection({ kind, freeGb }: { kind: 'video' | 'image'; freeGb: number | undefined }) {
  const packages = usePackages();
  const status = useTelaStatus().data;
  const list = packages.data ?? [];
  const available = packages.data != null;
  const variants: readonly TelaVariant[] =
    kind === 'video' ? ['codecs', 'fl2va-int4', 'fl2va-int8', 'fl2va-bf16', 'ref2va-int4'] : ['image-int4'];
  const hostFiles = new Set((status?.checkpoints ?? []).map((c) => c.file.toLowerCase()));
  const codecsReady = status?.codecs.text === true && status?.codecs.videoVae === true && status?.codecs.audioVae === true;

  return (
    <section>
      <div className="mb-3 flex items-end gap-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-[17px] font-medium text-fg">MiniMax-H3 · Native Tela Engine</h2>
          <p className="text-[13px] text-fg-subtle">
            Direct C++/CUDA inference (no ComfyUI) with quantized INT4/INT8/BF16 checkpoints and 8-step Draft → x0 Latent Refine.
          </p>
          {status && (
            <p className="mt-1 text-xs text-fg-muted">
              {status.available ? (
                <>
                  <span className="text-fg">Ready on host</span>
                  {' · '}
                  {status.checkpoints.length} checkpoint{status.checkpoints.length === 1 ? '' : 's'} detected
                  {' · '}
                  Latent cache: {mb(status.latentCache.usedBytes)} / {gb(status.latentCache.capBytes)} ({status.latentCache.sessions} active)
                </>
              ) : (
                <span className="text-warn">{status.why ?? 'Tela not detected on this host'}</span>
              )}
            </p>
          )}
        </div>
      </div>
      <div className="grid grid-cols-3 items-start gap-4">
        {variants.map((variant) => {
          const hint = variantFileHint[variant];
          const detected = variant === 'codecs' ? codecsReady : [...hostFiles].some((f) => f.includes(hint));
          return (
            <TelaCard
              key={variant}
              variant={variant}
              pkg={list.find((one) => one.family === 'tela-h3' && one.variant === variant)}
              detectedOnHost={detected}
              available={available}
              freeGb={freeGb}
            />
          );
        })}
      </div>
    </section>
  );
}
