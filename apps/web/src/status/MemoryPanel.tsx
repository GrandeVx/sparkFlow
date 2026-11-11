import { useState } from 'react';
import { useMemory, useReleaseMemory } from '../api/studio';
import { Confirm } from '../ui/Confirm';
import { card, cardTitle } from './styles';

const gb = (mb: number) => `${(mb / 1024).toFixed(1)} GB`;

function Row({ name, detail, size }: { name: string; detail: string; size: string }) {
  return (
    <div className="flex items-baseline gap-4 py-2.5 text-sm">
      <span className="min-w-0 flex-1 truncate text-fg">{name}</span>
      <span className="text-[13px] text-fg-subtle">{detail}</span>
      <span className="w-20 text-right font-medium text-fg tabular-nums">{size}</span>
    </div>
  );
}

// What holds memory: Studio's modules (and whether each is idle), and the largest programs Studio did not start;
// a release of what the idle modules hold, after a confirmation.
export function MemoryPanel() {
  const memory = useMemory();
  const release = useReleaseMemory();
  const [asking, setAsking] = useState(false);
  const releasable = memory.data?.releasable_mb ?? 0;
  // What a release gives back, in Studio's own words ("ComfyUI and its cached models").
  const idle = (memory.data?.modules ?? []).filter((module) => module.loaded && module.idle).map((module) => module.label);
  return (
    <section className={card}>
      <div className="flex items-start justify-between gap-6">
        <div>
          <h2 className={cardTitle}>Loaded in memory</h2>
          <p className="mt-1 text-[13px] text-fg-subtle">
            {releasable > 0 ? `${gb(releasable)} held by idle modules can be given back.` : 'Nothing idle to give back.'}
          </p>
        </div>
        <button
          type="button"
          disabled={releasable <= 0 || idle.length === 0 || release.isPending}
          onClick={() => setAsking(true)}
          className="h-8 shrink-0 rounded-lg border border-line-strong px-3 text-[13px] font-medium text-fg hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:opacity-40"
        >
          {release.isPending ? 'Releasing…' : 'Release idle memory'}
        </button>
      </div>
      {memory.error && <p className="mt-3 text-[13px] text-danger">{memory.error.message}</p>}
      {release.error && <p className="mt-3 text-[13px] text-danger">{release.error.message}</p>}
      <div className="mt-3 divide-y divide-line">
        {memory.data?.modules.map((module) => (
          <Row
            key={module.name}
            name={module.label.charAt(0).toUpperCase() + module.label.slice(1)}
            detail={module.loaded ? (module.idle ? 'Loaded, idle' : 'Loaded, in use') : 'Not loaded'}
            size={module.loaded ? gb(module.held_mb) : '—'}
          />
        ))}
      </div>
      <h3 className="mt-5 text-[13px] font-medium text-fg-muted">Other programs</h3>
      <div className="mt-1 divide-y divide-line">
        {memory.data?.others.length === 0 && <p className="py-2.5 text-[13px] text-fg-subtle">No large program outside Studio.</p>}
        {memory.data?.others.map((other) => (
          <Row key={other.pid} name={other.name} detail={`pid ${other.pid}${other.gpu ? ' · uses the GPU' : ''}`} size={gb(other.mb)} />
        ))}
      </div>
      {asking && (
        <Confirm
          title="Release idle memory?"
          detail={`Studio unloads what it holds but is not using now, about ${gb(releasable)}: ${idle.join(', ')}. A running job keeps what it uses, and programs Studio did not start are left alone. The next run that needs a released module loads it again, so it starts slower.`}
          action="Release"
          onConfirm={() => {
            setAsking(false);
            release.mutate();
          }}
          onCancel={() => setAsking(false)}
        />
      )}
    </section>
  );
}
