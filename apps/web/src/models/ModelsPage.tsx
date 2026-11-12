import { modelGroups, statusText, type Install, type LlmProviderView, type ModelInfo } from '@spark-flow/core';
import { useQuery } from '@tanstack/react-query';
import { Check, Copy, HardDrive, TriangleAlert } from 'lucide-react';
import { useRef, useState } from 'react';
import { capabilitiesQuery, discoverQuery, useLlmProviders, useSoundState, useStorage } from '../api/studio';
import { ServiceBadge } from '../llm/ServiceControl';
import { PageTitle } from '../shell/Shell';
import { StatsLink } from '../stats/StatsLink';
import { copyText, selectText } from '../ui/clipboard';

// The Spark is shared with large models: below this much free, a new one may not fit.
const LOW_FREE_PCT = 15;

function FreeDisk() {
  const storage = useStorage().data;
  const free = storage?.free_gb;
  const total = storage?.total_gb;
  if (free == null || total == null) return <p className="mb-8 text-sm text-fg-subtle">Reading the free disk space…</p>;
  const low = (free / total) * 100 < LOW_FREE_PCT;
  return (
    <div className={`mb-8 rounded-node border px-4 py-3 ${low ? 'border-warning/30 bg-warning/10' : 'border-line bg-node'}`}>
      <p className={`flex items-center gap-2.5 text-sm font-medium ${low ? 'text-warning' : 'text-fg'}`}>
        {low ? <TriangleAlert className="size-4" strokeWidth={1.75} /> : <HardDrive className="size-4" strokeWidth={1.75} />}
        <span className="tabular-nums">
          {Math.round(free)} GB free of {Math.round(total)} GB
        </span>
        <span className="ml-auto h-1.5 w-40 overflow-hidden rounded-full bg-raised">
          <span className={`block h-full rounded-full ${low ? 'bg-warning' : 'bg-fg-muted'}`} style={{ width: `${100 - (free / total) * 100}%` }} />
        </span>
      </p>
      {low && (
        <p className="mt-1 ml-6.5 text-[13px] text-warning/80">
          The disk is {Math.round(100 - (free / total) * 100)}% full: check a model's size before installing it.
        </p>
      )}
    </div>
  );
}

// A shell command to copy. Where the browser cannot copy (no clipboard on plain http and no copy command), the
// command is left selected for the user to copy by hand.
function Command({ text }: { text: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'selected'>('idle');
  const code = useRef<HTMLElement>(null);
  const copy = async () => {
    const copied = await copyText(text);
    if (!copied && code.current) selectText(code.current);
    setState(copied ? 'copied' : 'selected');
    setTimeout(() => setState('idle'), 2000);
  };
  return (
    <div className="mt-2 flex items-center gap-2 rounded-lg bg-canvas py-1 pr-1 pl-3">
      <code ref={code} className="min-w-0 flex-1 truncate font-mono text-xs text-fg-muted select-all" title={text}>
        {text}
      </code>
      <button
        type="button"
        onClick={() => void copy()}
        aria-label={`Copy ${text}`}
        className="flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-fg-muted hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none"
      >
        {state === 'copied' ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
        {state === 'copied' ? 'Copied' : state === 'selected' ? 'Selected: press ⌘C' : 'Copy'}
      </button>
    </div>
  );
}

// How to install: Studio's commands to copy, its notes as plain text, and where the files come from.
function InstallText({ install }: { install: Install }) {
  return (
    <>
      {install.commands.map((command) => (
        <Command key={command} text={command} />
      ))}
      {install.notes.map((note) => (
        <p key={note} className="mt-2 text-[13px] text-fg-muted">
          {note.charAt(0).toUpperCase() + note.slice(1)}
        </p>
      ))}
      {install.sources.length > 0 && <p className="mt-1.5 text-xs text-fg-subtle">From {install.sources.join(', ')}</p>}
    </>
  );
}

const statusTone: Record<ModelInfo['status'], string> = {
  installed: 'bg-hover text-fg',
  running: 'bg-hover text-fg',
  partial: 'border border-line-strong text-fg-muted',
  link: 'border border-line-strong text-fg-muted',
  convert: 'border border-line-strong text-fg-muted',
  missing: 'text-fg-subtle border border-line',
  stopped: 'text-fg-subtle border border-line',
};

// `provider`: an LLM the server starts and stops; its state and control take the badge's place.
function Model({ model, provider }: { model: ModelInfo; provider?: LlmProviderView | undefined }) {
  return (
    <div className="px-5 py-4">
      <div className="flex items-baseline gap-3">
        <span className="text-[15px] font-medium text-fg">{model.label}</span>
        {model.note && <span className="min-w-0 truncate text-[13px] text-fg-subtle">{model.note}</span>}
        <span className="ml-auto flex shrink-0 items-center gap-3">
          {model.sizeGb !== undefined && <span className="text-[13px] text-fg-muted tabular-nums">{model.sizeGb} GB</span>}
          {provider?.service ? (
            <ServiceBadge provider={provider} service={provider.service} />
          ) : (
            <span className={`rounded-md px-2 py-0.5 text-xs font-medium ${statusTone[model.status]}`}>{statusText[model.status]}</span>
          )}
        </span>
      </div>
      {model.detail && <p className="mt-1 text-[13px] text-fg-muted">{model.detail}</p>}
      {model.licence && <p className="mt-1 text-xs leading-relaxed text-fg-subtle">Licence: {model.licence}</p>}
      {model.install && <InstallText install={model.install} />}
    </div>
  );
}

// Every model Studio knows, grouped by what it makes, with its state, size, licence and install command, and the
// configured LLMs, with Start and Stop for those the server starts. Installing and deleting from here come later.
export function ModelsPage() {
  const caps = useQuery(capabilitiesQuery);
  const discover = useQuery(discoverQuery);
  const sound = useSoundState().data;
  const providers = useLlmProviders();
  const error = caps.error ?? discover.error;
  const groups = caps.data && discover.data ? modelGroups({ caps: caps.data, discover: discover.data, sound, providers }) : null;
  return (
    <>
      <PageTitle aside={<span className="pb-2"><StatsLink /></span>}>Models</PageTitle>
      <FreeDisk />
      <p className="-mt-5 mb-8 text-[13px] text-fg-subtle">
        Installing from here is not available yet: run a model's command on the Spark, then reload this page.
      </p>
      {error && <p className="text-[13px] text-danger">Could not read Studio's catalogue: {error.message}</p>}
      {!groups && !error && <p className="text-sm text-fg-subtle">Reading Studio's catalogue…</p>}
      <div className="flex flex-col gap-10">
        {groups?.map((group) => (
          <section key={group.id}>
            <h2 className="mb-3 text-[17px] font-medium text-fg">{group.label}</h2>
            <div className="divide-y divide-line rounded-node border border-line bg-node">
              {group.models.map((model) => (
                <Model key={model.id} model={model} provider={group.id === 'llm' ? providers?.find((one) => one.id === model.id) : undefined} />
              ))}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}
