import { LoaderCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import type { RunView } from '../run/runView';

const ordinal = (n: number) => (n === 1 ? '1 job' : `${n} jobs`);

export function caption(view: Exclude<RunView, { state: 'idle' }>): { text: string; fraction: number | null } {
  switch (view.state) {
    case 'starting':
      return { text: 'Sending to Studio…', fraction: null };
    case 'queued':
      return { text: view.ahead === null ? 'Queued' : view.ahead === 0 ? 'Queued, next up' : `Queued, ${ordinal(view.ahead)} ahead`, fraction: null };
    case 'running': {
      const stage = view.stage ? view.stage[0]?.toUpperCase() + view.stage.slice(1) : 'Running';
      return view.of > 0 ? { text: `${stage} ${view.at}/${view.of}`, fraction: view.at / view.of } : { text: stage, fraction: null };
    }
    case 'finishing':
      return { text: 'Saving the result…', fraction: 1 };
  }
}

// A running node's media area: Studio's live preview when there is one, else what the node showed, dimmed,
// under the stage, step progress or queue state.
export function RunProgress({ view, behind }: { view: Exclude<RunView, { state: 'idle' }>; behind: ReactNode }) {
  const { text, fraction } = caption(view);
  const preview = view.state === 'running' ? view.preview : null;
  return (
    <div className="relative bg-media">
      {preview ? (
        <img src={preview} alt="" decoding="async" draggable={false} className="block max-h-[560px] w-full object-contain" />
      ) : (
        <div className="opacity-35 saturate-50">{behind}</div>
      )}
      <div role="status" className="absolute inset-x-0 bottom-0 bg-linear-to-t from-black/75 to-transparent px-3.5 pt-8 pb-3">
        <div className="flex items-center gap-2 text-[13px] font-medium text-fg">
          <LoaderCircle className="size-3.5 animate-spin" strokeWidth={2} />
          <span className="tabular-nums">{text}</span>
          {fraction !== null && <span className="ml-auto text-fg-muted tabular-nums">{Math.round(fraction * 100)}%</span>}
        </div>
        <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/15">
          <div
            className={`h-full rounded-full bg-fg transition-[width] duration-500 ${fraction === null ? 'w-1/4 animate-pulse' : ''}`}
            style={fraction === null ? undefined : { width: `${fraction * 100}%` }}
          />
        </div>
      </div>
    </div>
  );
}

// A running node's state in one line, for nodes without a media area to draw it over.
export function RunLine({ view, text: own }: { view: Exclude<RunView, { state: 'idle' }>; text?: string }) {
  const { text, fraction } = caption(view);
  return (
    <div role="status" className="flex h-14 flex-col justify-center gap-2 px-3.5">
      <div className="flex items-center gap-2 text-[13px] font-medium text-fg">
        <LoaderCircle className="size-3.5 animate-spin" strokeWidth={2} />
        <span className="tabular-nums">{own ?? text}</span>
        {fraction !== null && <span className="ml-auto text-fg-muted tabular-nums">{Math.round(fraction * 100)}%</span>}
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-white/15">
        <div
          className={`h-full rounded-full bg-fg transition-[width] duration-500 ${fraction === null ? 'w-1/4 animate-pulse' : ''}`}
          style={fraction === null ? undefined : { width: `${fraction * 100}%` }}
        />
      </div>
    </div>
  );
}
