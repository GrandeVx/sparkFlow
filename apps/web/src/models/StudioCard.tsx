import {
  durationText,
  factsOf,
  modelChips,
  statusText,
  type LlmProviderView,
  type ModelGroupId,
  type ModelInfo,
  type StudioInstall,
  type WorkClass,
} from '@spark-flow/core';
import { useQuery } from '@tanstack/react-query';
import { Check, Circle } from 'lucide-react';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useInstallActions } from '../api/install';
import { capabilitiesQuery } from '../api/studio';
import { ServiceBadge, useNow } from '../llm/ServiceControl';
import { Confirm } from '../ui/Confirm';
import type { Tint } from './CardImage';
import { InstallText } from './Command';
import { Detail, ModelCard, primaryButton, secondaryButton, StateDot } from './ModelCard';
import { RunsLine, RunsTable, useModelRuns } from './ModelStats';

// Above this size, or with no size given, an install asks first: the Spark's disk is shared with the user's renders.
const ASK_ABOVE_GB = 10;

const workOf: Partial<Record<ModelGroupId, WorkClass>> = { video: 'video', image: 'picture', speech: 'audio', music: 'audio', sfx: 'audio', upscale: 'upscale', llm: 'llm' };
const tintOf: Record<ModelGroupId, Tint> = { video: 'video', image: 'image', speech: 'audio', music: 'audio', sfx: 'audio', upscale: 'video', llm: 'other', other: 'other' };

const stateTone = (status: ModelInfo['status']) => (status === 'installed' || status === 'running' ? 'on' : status === 'missing' || status === 'stopped' ? 'off' : 'warn');

// Studio's install of this model, while it runs or once it ended badly: how long, its last line, why it stopped.
function InstallLive({ job }: { job: StudioInstall }) {
  const now = useNow(job.state === 'running');
  const last = job.lines.at(-1);
  if (job.state === 'running')
    return (
      <div role="status" className="rounded-lg bg-canvas/60 px-3 py-2">
        <p className="flex items-center gap-2 text-xs text-fg">
          <span className="size-1.5 animate-pulse rounded-full bg-fg" />
          Installing{job.started === undefined ? '' : ` for ${durationText(Math.max(0, now - job.started * 1000))}`}
        </p>
        {last && <p className="mt-1 truncate font-mono text-[11px] text-fg-subtle" title={last}>{last}</p>}
      </div>
    );
  if (job.state !== 'failed' && job.state !== 'gated') return null;
  return (
    <div role="status" className="text-xs">
      <p className="text-danger">{job.reason ?? 'The install stopped.'}</p>
      {job.state === 'gated' && job.gate?.page && (
        <p className="mt-1 text-fg-muted">
          Its files are gated:{' '}
          <a href={job.gate.page} target="_blank" rel="noreferrer" className="text-fg underline underline-offset-2">
            accept the licence on Hugging Face
          </a>
          , then install again.
        </p>
      )}
    </div>
  );
}

// A model Studio knows: what it is, its state, and Install through Studio's own installer, with its progress and
// Cancel. An LLM the server starts has Start and Stop instead.
export function StudioCard({
  group,
  model,
  job,
  freeGb,
  provider,
}: {
  group: ModelGroupId;
  model: ModelInfo;
  job: StudioInstall | undefined;
  freeGb: number | undefined;
  provider?: LlmProviderView | undefined;
}) {
  const caps = useQuery(capabilitiesQuery).data;
  const { install, cancel } = useInstallActions();
  const [asking, setAsking] = useState(false);
  const facts = factsOf(group, model.id);
  const runs = useModelRuns(workOf[group], facts?.stats ?? [model.id]);
  const mine = job?.need != null && (job.need === model.need?.id || model.files?.some((one) => one.id === job.need) === true);
  const running = job?.state === 'running';
  const need = model.need;

  const start = () => {
    if (need === undefined) return;
    if (model.sizeGb !== undefined && model.sizeGb <= ASK_ABOVE_GB) install.mutate(need.id);
    else setAsking(true);
  };
  const sizeWords = model.sizeGb === undefined ? 'Studio does not say how large it is' : `It takes about ${model.sizeGb} GB`;
  const freeWords = freeGb === undefined ? '' : `, and the disk has ${Math.round(freeGb)} GB free`;
  const confirm = asking && need
    ? createPortal(
        <Confirm
          title={`Install ${model.label}?`}
          detail={`${sizeWords}${freeWords}. Studio runs ${need.command ? `“${need.command}”` : 'its installer'} on the Spark; it can take a while, and you can cancel it here.`}
          action="Install"
          busy={install.isPending}
          onConfirm={() => {
            setAsking(false);
            install.mutate(need.id);
          }}
          onCancel={() => setAsking(false)}
        />,
        document.body,
      )
    : null;

  const action = provider?.service ? (
    <ServiceBadge provider={provider} service={provider.service} />
  ) : mine && running ? (
    <button type="button" disabled={cancel.isPending} onClick={() => cancel.mutate()} className={secondaryButton}>
      Cancel
    </button>
  ) : need ? (
    <button
      type="button"
      disabled={running || install.isPending}
      title={running ? `${job.label ?? 'Another model'} is installing: one at a time` : undefined}
      onClick={start}
      className={primaryButton}
    >
      {mine && (job.state === 'failed' || job.state === 'gated') ? 'Try again' : 'Install'}
    </button>
  ) : null;

  const words = [
    mine && running ? 'Installing' : statusText[model.status],
    model.status === 'partial' ? model.detail : undefined,
    model.sizeGb === undefined ? undefined : `${model.sizeGb} GB`,
    !need && model.install && model.status !== 'installed' ? 'install by hand, see Details' : undefined,
  ].filter(Boolean);
  const files = model.files ?? [];
  const error = install.error ?? cancel.error;
  const hasDetails = !!(model.licence || model.sizeGb !== undefined || files.length > 0 || model.install || runs || (facts && (model.note || model.detail)));
  return (
    <>
      <ModelCard
        title={model.label}
        publisher={facts?.publisher}
        description={facts?.description ?? model.detail ?? model.note}
        image={facts?.image}
        tint={tintOf[group]}
        chips={modelChips(group, model.id, caps, { vision: provider?.vision === true })}
        adult={facts?.adult}
        state={
          <span className="flex items-center truncate" title={words.join(' · ')}>
            <StateDot tone={mine && running ? 'on' : stateTone(model.status)} />
            <span className="truncate">{words.join(' · ')}</span>
          </span>
        }
        action={action}
        stats={runs && <RunsLine runs={runs} />}
        live={
          (mine && job) || error ? (
            <>
              {mine && job && <InstallLive job={job} />}
              {error && <p className="text-xs text-danger">{error.message}</p>}
            </>
          ) : undefined
        }
        details={
          hasDetails && <>
            {facts && (model.note || model.detail) && <Detail label="Studio says">{[model.note, model.detail].filter(Boolean).join(' · ')}</Detail>}
            {model.licence && <Detail label="Licence">{model.licence}</Detail>}
            {model.sizeGb !== undefined && <Detail label="Size">{model.sizeGb} GB</Detail>}
            {files.length > 0 && (
              <Detail label="Files">
                <ul className="flex flex-col gap-0.5">
                  {files.map((file) => (
                    <li key={file.id} className="flex items-center gap-1.5">
                      {file.present ? <Check className="size-3.5 shrink-0 text-fg-muted" /> : <Circle className="size-3 shrink-0 text-fg-subtle" />}
                      <span className={`truncate ${file.present ? '' : 'text-fg-subtle'}`}>{file.label}</span>
                      {file.optional && <span className="shrink-0 text-xs text-fg-subtle">optional</span>}
                    </li>
                  ))}
                </ul>
              </Detail>
            )}
            {model.install && (
              <Detail label={need ? 'Or install by hand' : 'Install by hand'}>
                <InstallText install={model.install} />
              </Detail>
            )}
            {mine && job && job.lines.length > 0 && (
              <Detail label="Installer output">
                <pre className="max-h-48 overflow-auto rounded-lg bg-canvas p-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-fg-subtle">{job.lines.join('\n')}</pre>
              </Detail>
            )}
            {runs && (
              <Detail label="Run times here">
                <RunsTable runs={runs} />
              </Detail>
            )}
          </>
        }
      />
      {confirm}
    </>
  );
}
