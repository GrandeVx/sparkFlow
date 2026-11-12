import { llmWarnings, type StudioTelemetry } from '@spark-flow/core';
import { LoaderCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import { useLlmProviders, useStudioJobs, useTelemetryHistory, useVideoEngines } from '../api/studio';
import { PageTitle } from '../shell/Shell';
import { StatsLink } from '../stats/StatsLink';
import { Chart } from './Chart';
import { EngineIndicator } from './EngineIndicator';
import { enginesUp } from './engineUp';
import { niceCeil, type Sample } from './chartScale';
import { useLive } from './live';
import { MemoryPanel } from './MemoryPanel';
import { known } from './StatusChip';
import { card, cardTitle } from './styles';

const WINDOW = 600;
type Reading = 'gpu' | 'mem' | 'temp' | 'power';

function Metric({ title, value, sub, children }: { title: string; value: string; sub?: string | undefined; children: ReactNode }) {
  return (
    <section className={card}>
      <h2 className={cardTitle}>{title}</h2>
      <p className="mt-1.5 flex items-baseline gap-2">
        <span className="text-[26px] font-normal tracking-[-0.01em] text-fg tabular-nums">{value}</span>
        {sub && <span className="text-[13px] text-fg-subtle">{sub}</span>}
      </p>
      {children}
    </section>
  );
}

const gb = (mb: number) => `${Math.round(mb / 1024)} GB`;
const shown = (value: number | null | undefined, unit: string, digits = 0) => (known(value) ? `${value.toFixed(digits)}${unit}` : '—');

// GPU, memory, temperature and power with the last ten minutes, disk, Studio's jobs and what holds memory. Live
// numbers come from Studio's event stream (every 2 s); the charts from its history (a sample every 10 s), with the
// live reading as their last point.
export function StatusPage() {
  const telemetry = useLive((state) => state.telemetry);
  const connected = useLive((state) => state.connected);
  const history = useTelemetryHistory();
  const llm = llmWarnings(useLlmProviders());
  const up = enginesUp(useVideoEngines());
  const samples = history.data?.samples ?? [];
  // The Spark's clock, not this computer's: they may differ by seconds. The later of the live reading and the
  // history, so the charts keep moving when the event stream drops while the history is still read.
  const to = Math.max(telemetry?.time ?? 0, samples.at(-1)?.t ?? 0);
  const live: Record<Reading, number | null | undefined> = {
    gpu: telemetry?.gpu?.util_pct,
    mem: telemetry?.memory?.used_pct,
    temp: telemetry?.gpu?.temp_c,
    power: telemetry?.gpu?.power_w,
  };
  const series = (key: Reading): Sample[] => [
    ...samples.map((sample) => ({ t: sample.t, v: sample[key] })),
    ...(telemetry?.time ? [{ t: telemetry.time, v: live[key] }] : []),
  ];
  const top = (key: Reading, floor: number) => niceCeil(Math.max(0, ...series(key).flatMap(({ v }) => (known(v) ? [v] : []))), floor);
  const chart = { to, window: WINDOW, min: 0 };

  const memory = telemetry?.memory;
  const floorPct = known(memory?.floor_mb) && known(memory.total_mb) ? 100 - (memory.floor_mb / memory.total_mb) * 100 : undefined;
  const used = known(memory?.total_mb) && known(memory.available_mb) ? memory.total_mb - memory.available_mb : null;

  return (
    <>
      <PageTitle
        aside={
          <span className="flex items-center gap-4 pb-2 text-[13px] text-fg-subtle">
            <StatsLink />
            {connected ? 'Live from the Spark' : 'Reconnecting to the Spark…'}
          </span>
        }
      >
        Status
      </PageTitle>
      {[...llm, ...(telemetry?.warnings ?? [])].map((warning) => (
        <p key={warning} className="mb-3 rounded-lg bg-warning/10 px-3 py-2 text-[13px] text-warning">
          {warning}
        </p>
      ))}
      {up.map((one) => (
        <div key={one.engine.id} className="mb-3">
          <EngineIndicator {...one} />
        </div>
      ))}
      {history.error && <p className="mb-3 text-[13px] text-danger">The history could not be read: {history.error.message}</p>}
      <div className="grid grid-cols-2 gap-4">
        <Metric title="GPU" value={shown(live.gpu, '%')} sub={telemetry?.gpu?.name ?? undefined}>
          <Chart {...chart} samples={series('gpu')} max={100} unit="%" color="var(--color-port-image)" />
        </Metric>
        <Metric
          title="Memory (unified)"
          value={used === null ? '—' : `${gb(used)} used`}
          sub={known(memory?.total_mb) && known(memory.available_mb) ? `${gb(memory.available_mb)} available of ${gb(memory.total_mb)}` : undefined}
        >
          <Chart
            {...chart}
            samples={series('mem')}
            max={100}
            unit="%"
            color="var(--color-port-video)"
            guide={floorPct === undefined || !known(memory?.floor_mb) ? undefined : { value: floorPct, label: `Guard keeps ${gb(memory.floor_mb)} free` }}
          />
        </Metric>
        <Metric title="Temperature" value={shown(live.temp, ' °C')}>
          <Chart {...chart} samples={series('temp')} max={top('temp', 100)} unit="°" color="var(--color-port-audio)" />
        </Metric>
        <Metric title="Power" value={shown(live.power, ' W', 1)}>
          <Chart {...chart} samples={series('power')} max={top('power', 50)} unit=" W" color="var(--color-fg-muted)" />
        </Metric>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-4">
        <Disk disk={telemetry?.disk} />
        <Jobs jobs={telemetry?.jobs} />
      </div>
      <div className="mt-4">
        <MemoryPanel />
      </div>
    </>
  );
}

function Disk({ disk }: { disk: StudioTelemetry['disk'] }) {
  const pct = known(disk?.used_pct) ? disk.used_pct : null;
  return (
    <Metric title="Disk" value={shown(disk?.free_gb, ' GB free')} sub={known(disk?.total_gb) ? `of ${Math.round(disk.total_gb)} GB` : undefined}>
      {pct !== null && (
        <>
          <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-raised">
            <div className="h-full rounded-full bg-fg-muted" style={{ width: `${pct}%` }} />
          </div>
          <p className="mt-2 text-[13px] text-fg-subtle tabular-nums">{Math.round(pct)}% used</p>
        </>
      )}
    </Metric>
  );
}

// What Studio renders now and what waits, oldest first.
function Jobs({ jobs }: { jobs: StudioTelemetry['jobs'] }) {
  const list = useStudioJobs();
  const queued = (list.data ?? []).filter((job) => job.status === 'queued').toSorted((a, b) => a.created - b.created);
  const current = jobs?.current;
  const progress = current?.progress;
  return (
    <section className={card}>
      <h2 className={cardTitle}>Jobs</h2>
      {current ? (
        <div className="mt-3">
          <p className="flex items-center gap-2 text-sm text-fg">
            <LoaderCircle className="size-3.5 shrink-0 animate-spin text-fg-muted" strokeWidth={2} />
            <span className="truncate">{current.title ?? 'Rendering'}</span>
            {progress && progress.of > 0 && (
              <span className="ml-auto shrink-0 text-[13px] text-fg-subtle tabular-nums">
                {progress.stage} {progress.at}/{progress.of}
              </span>
            )}
          </p>
          {progress && progress.of > 0 && (
            <div className="mt-2 h-1 overflow-hidden rounded-full bg-raised">
              <div className="h-full rounded-full bg-fg" style={{ width: `${(progress.at / progress.of) * 100}%` }} />
            </div>
          )}
        </div>
      ) : (
        <p className="mt-3 text-sm text-fg-subtle">{jobs ? 'Nothing is rendering.' : 'Waiting for the Spark…'}</p>
      )}
      <h3 className="mt-4 text-[13px] font-medium text-fg-muted">Queue{jobs && jobs.queued > 0 ? ` · ${jobs.queued}` : ''}</h3>
      {queued.length === 0 ? (
        <p className="mt-1 text-[13px] text-fg-subtle">Empty.</p>
      ) : (
        <ol className="mt-1 flex flex-col gap-1 text-[13px] text-fg">
          {queued.map((job, index) => (
            <li key={job.id} className="flex gap-2">
              <span className="w-4 text-fg-subtle tabular-nums">{index + 1}</span>
              <span className="truncate">{job.title}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
