import { factsOf, modelChips, packageVariants, type LtxVariant } from '@spark-flow/core';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { usePackageAction, usePackages, type LtxPackage, type PackageAction } from '../api/packages';
import { useVideoEngines } from '../api/studio';
import { ServiceBadge } from '../llm/ServiceControl';
import { Confirm } from '../ui/Confirm';
import { Detail, ModelCard, primaryButton, secondaryButton, StateDot } from './ModelCard';
import { RunsLine, RunsTable, useModelRuns } from './ModelStats';

const names: Record<LtxVariant, string> = { official: 'LTX-2.5 Official', community: 'LTX-2.5 Community', uncensored: 'LTX-2.5 Uncensored' };
// Whole gigabytes from 10 GB up (a model's size), tenths below (a download under way).
const gb = (bytes: number) => `${bytes >= 1e10 ? Math.round(bytes / 1e9) : Math.round(bytes / 1e8) / 10} GB`;
const ENGINE = 'ltx25';

type Asking = { action: PackageAction; title: string; detail: string; verb: string; danger: boolean };

function ActiveBadge() {
  return (
    <span className="flex items-center gap-1.5 rounded-md bg-canvas/75 px-2 py-0.5 text-[11px] font-medium text-fg backdrop-blur-md">
      <span className="size-1.5 rounded-full bg-fg" />
      Active
    </span>
  );
}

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

// One LTX-2.5 build: install it (after a confirmation with its size and the free disk), follow the download, cancel,
// make it the one the engine uses, delete it. Without the package routes on the server, it says so.
function LtxCard({ variant, pkg, available, tokenSet, freeGb }: { variant: LtxVariant; pkg: LtxPackage | undefined; available: boolean; tokenSet: boolean; freeGb: number | undefined }) {
  const facts = factsOf('ltx', variant);
  const act = usePackageAction();
  const [asking, setAsking] = useState<Asking | null>(null);
  const runs = useModelRuns('video', facts?.stats ?? []);
  const size = pkg?.sizeBytes == null ? undefined : gb(pkg.sizeBytes);
  const blocked = pkg?.needsToken === true && !tokenSet;
  const run = (action: PackageAction) => pkg && act.mutate({ id: pkg.id, action });

  const askInstall = () =>
    setAsking({
      action: 'install',
      title: `Install ${pkg?.label ?? names[variant]}?`,
      detail: `${size ? `It downloads about ${size}` : 'The server does not say how large it is'}${freeGb === undefined ? '' : `, and the disk has ${Math.round(freeGb)} GB free`}.${pkg?.licence ? ` Licence: ${pkg.licence}.` : ''} You can cancel it here.`,
      verb: 'Install',
      danger: false,
    });
  const askDelete = () =>
    setAsking({
      action: 'delete',
      title: `Delete ${pkg?.label ?? names[variant]}?`,
      detail: `This frees ${size ?? 'its space'} on the Spark. It cannot be undone: using it again means downloading it all again.`,
      verb: 'Delete',
      danger: true,
    });

  const state = !available || pkg === undefined
    ? { tone: 'off' as const, text: 'Install not available yet' }
    : pkg.state === 'installing'
      ? { tone: 'on' as const, text: 'Downloading' }
      : pkg.state === 'installed'
        ? { tone: 'on' as const, text: ['Installed', size, pkg.active ? 'the engine uses it' : undefined].filter(Boolean).join(' · ') }
        : pkg.state === 'failed'
          ? { tone: 'warn' as const, text: 'The install failed' }
          : { tone: 'off' as const, text: ['Not installed', size, blocked ? 'needs a Hugging Face token' : undefined].filter(Boolean).join(' · ') };

  const action =
    pkg === undefined || !available ? null : pkg.state === 'installing' ? (
      <button type="button" disabled={act.isPending} onClick={() => run('cancel')} className={secondaryButton}>
        Cancel
      </button>
    ) : pkg.state === 'installed' ? (
      pkg.active ? null : (
        <button type="button" disabled={act.isPending} onClick={() => run('activate')} className={secondaryButton}>
          Use this one
        </button>
      )
    ) : (
      <button type="button" disabled={act.isPending || blocked} title={blocked ? 'Set the Hugging Face token first (top of the page)' : undefined} onClick={askInstall} className={primaryButton}>
        {pkg.state === 'failed' ? 'Try again' : 'Install'}
      </button>
    );

  const error = act.error?.message ?? (pkg?.state === 'failed' ? pkg.error : null);
  return (
    <>
      <ModelCard
        title={names[variant]}
        tag={variant === 'community' ? 'Recommended' : undefined}
        publisher={pkg?.repo.split('/')[0] || facts?.publisher}
        description={facts?.description}
        image={facts?.image}
        tint="video"
        chips={modelChips('ltx', variant, undefined, { max: facts?.adult ? 4 : 5 })}
        adult={facts?.adult}
        ribbon={variant === 'uncensored' ? 'Uncensored' : undefined}
        badge={pkg?.active ? <ActiveBadge /> : undefined}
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
              <Detail label="Build">{pkg.label}</Detail>
              {pkg.licence && <Detail label="Licence">{pkg.licence}</Detail>}
              {size && <Detail label="Size">{size}</Detail>}
              {pkg.repo && (
                <Detail label="Files">
                  <a href={`https://huggingface.co/${pkg.repo}`} target="_blank" rel="noreferrer" className="text-fg underline-offset-2 hover:underline">
                    huggingface.co/{pkg.repo}
                  </a>
                  {pkg.needsToken && <p className="text-xs text-fg-subtle">Gated: accept the licence on that page, with the account of the token.</p>}
                </Detail>
              )}
              {pkg.active && runs && (
                <Detail label="Run times here">
                  <RunsTable runs={runs} />
                </Detail>
              )}
              {pkg.state === 'installed' && (
                <div>
                  <button
                    type="button"
                    disabled={pkg.active || act.isPending}
                    title={pkg.active ? 'The engine uses it: choose another build first' : undefined}
                    onClick={askDelete}
                    className="h-7 rounded-md px-2 -ml-2 text-xs font-medium text-danger hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:opacity-40"
                  >
                    Delete from the Spark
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
              setAsking(null);
              run(asking.action);
            }}
            onCancel={() => setAsking(null)}
          />,
          document.body,
        )}
    </>
  );
}

// LTX-2.5 on our own engine: the engine's state with Start and Stop, and its three builds. `tokenSet`: a Hugging Face
// token is saved (the official build is gated).
export function LtxSection({ tokenSet, freeGb }: { tokenSet: boolean; freeGb: number | undefined }) {
  const packages = usePackages();
  const engine = useVideoEngines()?.find((one) => one.id === ENGINE);
  const runs = useModelRuns('video', [ENGINE]);
  const list = packages.data ?? [];
  const available = packages.data != null;
  return (
    <section>
      <div className="mb-3 flex items-end gap-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-[17px] font-medium text-fg">LTX-2.5</h2>
          <p className="text-[13px] text-fg-subtle">
            Runs on Spark Flow’s own engine, beside Studio.
            {packages.error && <span className="text-danger"> The builds could not be read: {packages.error.message}</span>}
          </p>
          {runs && <div className="mt-1 [&_p]:text-xs"><RunsLine runs={runs} /></div>}
        </div>
        {engine && <ServiceBadge provider={engine} service={engine.service} engine />}
      </div>
      <div className="grid grid-cols-3 items-start gap-4">
        {packageVariants.map((variant) => (
          <LtxCard
            key={variant}
            variant={variant}
            pkg={list.find((one) => one.family === ENGINE && one.variant === variant)}
            available={available}
            tokenSet={tokenSet}
            freeGb={freeGb}
          />
        ))}
      </div>
    </section>
  );
}
