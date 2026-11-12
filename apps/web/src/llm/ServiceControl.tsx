import type { LlmProviderView, LlmService } from '@spark-flow/core';
import { CircleDot, CircleSlash, LoaderCircle, TriangleAlert } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useLlmService } from '../api/llm';
import { Confirm } from '../ui/Confirm';
import { serviceBadge, serviceLine } from './serviceText';

type Asking = { kind: 'start' | 'stop' | 'force'; title?: string; detail?: string };

// The time, every second while `ticking`.
export function useNow(ticking: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticking]);
  return now;
}

export type ServiceControl = {
  // Opens the confirmation of a start or a stop; `title` in place of the usual one.
  ask(kind: 'start' | 'stop', title?: string): void;
  // The confirmation, when one is open; render it anywhere (it sits over the page).
  dialog: ReactNode;
  pending: boolean;
  // Why the server refused the last start or stop.
  error: string | null;
};

// Starting and stopping a provider's service (or a video engine's, `engine`), each after a confirmation that says
// what it does. A stop the server refuses because our nodes are running on it asks again, and then cuts them off.
export function useServiceControl(provider: Pick<LlmProviderView, 'id' | 'label'> | undefined, engine = false): ServiceControl {
  const service = useLlmService();
  const [asking, setAsking] = useState<Asking | null>(null);
  const [error, setError] = useState<string | null>(null);
  const send = (action: 'start' | 'stop', force = false) => {
    if (provider === undefined) return;
    service.mutate(
      { id: provider.id, action, force, engine },
      {
        onSuccess: (outcome) => {
          if (outcome.ok) return setError(null);
          if (outcome.runs !== undefined && !force) return setAsking({ kind: 'force', detail: `${outcome.error}.` });
          setError(outcome.error);
        },
        onError: (failed) => setError(failed.message),
      },
    );
  };
  const label = provider?.label ?? (engine ? 'the video engine' : 'the LLM');
  const words = {
    start: {
      title: `Start ${label}?`,
      detail: engine
        ? `Studio first unloads the models it has cached and is not using. ${label} starts in seconds and loads its models on its first run, in about a minute; until it is stopped, Studio cannot generate from here and the LLM cannot start. While ${label} is loaded, do not start renders from Studio's own page: both together can run out of memory.`
        : `Studio first unloads the models it has cached and is not using, so the next image or video run loads them again. Loading ${label} takes several minutes, and while it is loaded, images and video may not fit in memory.`,
      action: 'Start',
    },
    stop: {
      title: `Stop ${label}?`,
      detail: `This frees the memory ${label} holds, for Studio. ${engine ? 'Any clip it is rendering now is cut off.' : 'Any answer it is writing now is cut off.'}`,
      action: 'Stop',
    },
    force: { title: `Stop ${label} anyway?`, detail: '', action: 'Stop anyway' },
  };
  const open = asking && words[asking.kind];
  const dialog =
    asking && open
      ? createPortal(
          <Confirm
            title={asking.title ?? open.title}
            detail={asking.detail ?? open.detail}
            action={open.action}
            danger={asking.kind === 'force'}
            busy={service.isPending}
            onConfirm={() => {
              setAsking(null);
              send(asking.kind === 'start' ? 'start' : 'stop', asking.kind === 'force');
            }}
            onCancel={() => setAsking(null)}
          />,
          document.body,
        )
      : null;
  return {
    ask: (kind, title) => {
      setError(null);
      setAsking(title === undefined ? { kind } : { kind, title });
    },
    dialog,
    pending: service.isPending,
    error,
  };
}

const icons: Record<LlmService['state'], ReactNode> = {
  stopped: <CircleSlash className="size-3.5 shrink-0" strokeWidth={1.75} />,
  starting: <LoaderCircle className="size-3.5 shrink-0 animate-spin" strokeWidth={2} />,
  running: <CircleDot className="size-3.5 shrink-0" strokeWidth={1.75} />,
  stopping: <LoaderCircle className="size-3.5 shrink-0 animate-spin" strokeWidth={2} />,
  failed: <TriangleAlert className="size-3.5 shrink-0 text-warning" strokeWidth={1.75} />,
};

const small =
  'nodrag h-6 shrink-0 rounded-md border border-line-strong px-2 text-xs font-medium text-fg hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:opacity-50';

// The node's line about its provider's service: its state (with the time it has been starting), and Start or Stop.
export function ServiceStrip({ label, service, control }: { label: string; service: LlmService; control: ServiceControl }) {
  const now = useNow(service.state === 'starting');
  const { text, action } = serviceLine(label, service, now);
  return (
    <div role="status" className="border-t border-line px-4 py-2 text-xs text-fg-muted">
      <p className="flex items-center gap-2">
        {icons[service.state]}
        <span className={`min-w-0 flex-1 ${service.state === 'failed' ? 'text-warning' : ''} tabular-nums`}>{text}</span>
        {action && (
          <button type="button" disabled={control.pending} onClick={() => control.ask(action)} className={small}>
            {action === 'start' ? 'Start it' : 'Stop'}
          </button>
        )}
      </p>
      {control.error && <p className="mt-1 ml-5.5 text-danger select-text">{control.error}</p>}
      {control.dialog}
    </div>
  );
}

// The Models page's state and control of an LLM the server starts (or a video engine, `engine`): the badge, Start or
// Stop, and why it failed.
export function ServiceBadge({ provider, service, engine = false }: { provider: Pick<LlmProviderView, 'id' | 'label'>; service: LlmService; engine?: boolean }) {
  const control = useServiceControl(provider, engine);
  const now = useNow(service.state === 'starting');
  const { action } = serviceLine(provider.label, service, now);
  const on = service.state === 'running' || service.state === 'starting';
  return (
    <span className="flex flex-col items-end gap-1">
      <span className="flex items-center gap-2">
        <span
          className={`rounded-md px-2 py-0.5 text-xs font-medium tabular-nums ${on ? 'bg-hover text-fg' : service.state === 'failed' ? 'border border-warning/30 text-warning' : 'border border-line text-fg-subtle'}`}
        >
          {serviceBadge(service, now)}
        </span>
        {action && (
          <button
            type="button"
            disabled={control.pending}
            onClick={() => control.ask(action)}
            className="h-7 rounded-md border border-line-strong px-2.5 text-xs font-medium text-fg hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:opacity-40"
          >
            {action === 'start' ? 'Start' : 'Stop'}
          </button>
        )}
      </span>
      {(control.error ?? (service.state === 'failed' ? service.error : undefined)) && (
        <span className="max-w-80 text-right text-xs text-danger">{control.error ?? service.error}</span>
      )}
      {control.dialog}
    </span>
  );
}
