import { llmWarnings, type StudioTelemetry } from '@spark-flow/core';
import { Cpu, LoaderCircle, TriangleAlert } from 'lucide-react';
import { useLlmProviders, useVideoEngines } from '../api/studio';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/Popover';
import { EngineIndicator } from './EngineIndicator';
import { enginesUp } from './engineUp';
import { useLive } from './live';

const gb = (mb: number) => `${(mb / 1024).toFixed(0)} GB`;
export const known = (value: number | null | undefined): value is number => typeof value === 'number';

// "Rendering 6/20", "2 queued", or null when Studio is idle.
function jobState(jobs: StudioTelemetry['jobs']): string | null {
  if (!jobs || jobs.running + jobs.queued === 0) return null;
  const progress = jobs.current?.progress;
  const running = jobs.running > 0 ? (progress && progress.of > 0 ? `Rendering ${progress.at}/${progress.of}` : 'Rendering') : null;
  const queued = jobs.queued > 0 ? `${jobs.queued} queued` : null;
  return [running, queued].filter(Boolean).join(' · ');
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-6">
      <span className="text-fg-subtle">{label}</span>
      <span className="font-medium text-fg tabular-nums">{value}</span>
    </div>
  );
}

// The chip's numbers: GPU load, memory used and temperature; the queue; whether Studio warns.
export function glance(telemetry: StudioTelemetry) {
  const { gpu, memory } = telemetry;
  const used = known(memory?.total_mb) && known(memory.available_mb) ? memory.total_mb - memory.available_mb : null;
  const parts = [
    known(gpu?.util_pct) ? `GPU ${Math.round(gpu.util_pct)}%` : null,
    used === null ? null : gb(used),
    known(gpu?.temp_c) ? `${Math.round(gpu.temp_c)}°C` : null,
  ].filter((part) => part !== null);
  return { used, busy: jobState(telemetry.jobs), warn: telemetry.warnings.length > 0, parts };
}

// The Spark at a glance, from Studio's telemetry: GPU load, memory used, temperature and the queue; power, free disk
// and Studio's own warnings in a popover. Amber only when Studio warns, or an LLM we start holds the memory.
export function StatusChip() {
  const llm = llmWarnings(useLlmProviders());
  const up = enginesUp(useVideoEngines());
  const telemetry = useLive((state) => state.telemetry);
  const connected = useLive((state) => state.connected);
  if (telemetry === null) {
    return <span className="flex items-center gap-2 px-2.5 text-[13px] text-fg-subtle">{connected ? 'Spark' : 'Connecting to the Spark…'}</span>;
  }
  const { gpu, memory, disk, warnings } = telemetry;
  const seen = glance(telemetry);
  const { used, busy, parts } = seen;
  const all = [...llm, ...warnings];
  const warn = all.length > 0;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Spark status: ${[...parts, busy ?? 'idle', ...llm, ...(seen.warn ? [`${warnings.length} warning${warnings.length === 1 ? '' : 's'} from Studio`] : [])].join(', ')}`}
          className={`flex h-9 items-center gap-2 rounded-lg px-2.5 text-[13px] tabular-nums hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none data-[state=open]:bg-hover ${
            warn ? 'text-warning' : 'text-fg-muted'
          } ${connected ? '' : 'opacity-50'}`}
        >
          {warn ? <TriangleAlert className="size-4" strokeWidth={1.75} /> : <Cpu className="size-4" strokeWidth={1.75} />}
          {parts.join(' · ')}
          {busy && (
            <span className="flex items-center gap-1.5 rounded-md bg-hover px-1.5 py-0.5 text-xs font-medium text-fg">
              <LoaderCircle className="size-3 animate-spin" strokeWidth={2} />
              {busy}
            </span>
          )}
          {up.map(({ engine, text, busy }) => (
            <span key={engine.id} className="flex items-center gap-1.5 rounded-md bg-hover px-1.5 py-0.5 text-xs font-medium text-fg">
              {busy && <LoaderCircle className="size-3 animate-spin" strokeWidth={2} />}
              {text}
            </span>
          ))}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-72 flex-col gap-1.5 p-3.5 text-[13px]">
        <span className="mb-1 text-xs font-medium text-fg-subtle">{connected ? 'Spark, live' : 'Spark, last reading (reconnecting)'}</span>
        {known(gpu?.util_pct) && <Row label="GPU" value={`${Math.round(gpu.util_pct)}%`} />}
        {known(gpu?.temp_c) && <Row label="Temperature" value={`${Math.round(gpu.temp_c)} °C`} />}
        {known(gpu?.power_w) && <Row label="Power" value={`${Math.round(gpu.power_w)} W`} />}
        {used !== null && known(memory?.total_mb) && <Row label="Memory" value={`${gb(used)} of ${gb(memory.total_mb)}`} />}
        {known(disk?.free_gb) && <Row label="Free disk" value={`${Math.round(disk.free_gb)} GB`} />}
        <Row label="Jobs" value={busy ?? 'Idle'} />
        {telemetry.jobs?.current?.title && <span className="truncate text-xs text-fg-subtle">Now: {telemetry.jobs.current.title}</span>}
        {up.map((one) => (
          <EngineIndicator key={one.engine.id} {...one} />
        ))}
        {all.map((warning) => (
          <p key={warning} className="mt-1 rounded-md bg-warning/10 px-2 py-1.5 text-xs text-warning">
            {warning}
          </p>
        ))}
      </PopoverContent>
    </Popover>
  );
}
