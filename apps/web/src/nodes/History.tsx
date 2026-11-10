import type { Generation } from '@spark-flow/core';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { viewGeneration } from '../run/runs';

const step =
  'flex size-6 items-center justify-center rounded-md text-fg-muted hover:bg-white/10 hover:text-fg disabled:opacity-30 disabled:hover:bg-transparent focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none';

// Steps through a node's runs, over its media. A successful run stepped to becomes the node's output; a failed or
// cancelled one shows why. `inline`: placed by the parent, not in the media's top right corner.
export function History({
  nodeId,
  generations,
  shown,
  inline = false,
}: {
  nodeId: string;
  generations: readonly Generation[];
  shown: Generation;
  inline?: boolean;
}) {
  const index = generations.findIndex((generation) => generation.id === shown.id);
  const go = (to: number) => {
    const next = generations[to];
    if (next) viewGeneration(nodeId, next);
  };
  return (
    <div className={`nodrag ${inline ? '' : 'absolute top-2.5 right-2.5'} flex h-8 items-center gap-0.5 rounded-lg bg-black/60 px-1 text-xs font-medium text-fg backdrop-blur-md`}>
      <button type="button" aria-label="Previous run" disabled={index <= 0} onClick={() => go(index - 1)} className={step}>
        <ChevronLeft className="size-4" />
      </button>
      <span className={`min-w-10 text-center tabular-nums ${shown.status === 'error' ? 'text-danger' : ''}`}>
        {index + 1} / {generations.length}
      </span>
      <button type="button" aria-label="Next run" disabled={index >= generations.length - 1} onClick={() => go(index + 1)} className={step}>
        <ChevronRight className="size-4" />
      </button>
    </div>
  );
}
