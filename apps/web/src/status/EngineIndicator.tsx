import type { VideoEngineView } from '@spark-flow/core';
import { LoaderCircle } from 'lucide-react';
import { useServiceControl } from '../llm/ServiceControl';
import { reminder } from './engineUp';

// A video engine that holds the Spark's memory: its state, the reminder while it is loaded, and Stop.
export function EngineIndicator({ engine, text, busy }: { engine: VideoEngineView; text: string; busy: boolean }) {
  const control = useServiceControl(engine, true);
  return (
    <div role="status" className="flex flex-col gap-1 rounded-md bg-hover px-2 py-1.5 text-xs">
      <p className="flex items-center gap-2 font-medium text-fg">
        {busy && <LoaderCircle className="size-3 shrink-0 animate-spin" strokeWidth={2} />}
        <span className="min-w-0 flex-1">{text}</span>
        {engine.service.state === 'running' && (
          <button
            type="button"
            disabled={control.pending}
            onClick={() => control.ask('stop')}
            className="h-6 shrink-0 rounded-md border border-line-strong px-2 text-xs font-medium text-fg hover:bg-raised focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:opacity-50"
          >
            Stop
          </button>
        )}
      </p>
      {engine.service.state === 'running' && <p className="text-fg-muted">{reminder}</p>}
      {control.error && <p className="text-danger select-text">{control.error}</p>}
      {control.dialog}
    </div>
  );
}
