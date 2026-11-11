import type { NodeType } from '@spark-flow/core';
import { Plus, type LucideIcon } from 'lucide-react';
import { Link } from 'wouter';
import { nodeCatalog } from '../canvas/catalog';
import { FlowCard, coverBox } from '../flows/FlowCard';
import { useFlowList, useStartFlow } from '../flows/useFlows';

// Literal class names so Tailwind sees them: the colour of the node's output port.
const starters: { type: NodeType; text: string; tile: string }[] = [
  { type: 'image', text: 'Generate a picture from a prompt, or edit pictures you connect', tile: 'bg-port-image' },
  { type: 'video', text: 'Make a clip from a prompt, a first frame or reference media', tile: 'bg-port-video' },
  { type: 'tts', text: 'Read a text aloud in a stock voice, or one cloned from a clip', tile: 'bg-port-audio' },
];
const quick: { type: NodeType | null; label: string; icon: LucideIcon }[] = [
  { type: 'music', label: 'Music', icon: nodeCatalog.music.icon },
  { type: 'llm', label: 'LLM', icon: nodeCatalog.llm.icon },
  { type: null, label: 'Empty flow', icon: Plus },
];
const RECENTS = 6;

const card = 'border border-line bg-node text-left transition-colors hover:bg-raised focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:opacity-60';

export function HomePage() {
  const flows = useFlowList();
  const start = useStartFlow();
  // When the list was read: the times are as of then, and move on with each read.
  const now = flows.dataUpdatedAt;
  return (
    <>
      <h1 className="mb-8 text-[30px] font-normal tracking-[-0.015em] text-fg">What would you like to create?</h1>
      <div className="grid grid-cols-3 gap-4">
        {starters.map(({ type, text, tile }) => {
          const { icon: Icon, label } = nodeCatalog[type];
          return (
            <button key={type} type="button" disabled={start.isPending} onClick={() => start.mutate(type)} className={`${card} flex flex-col rounded-node p-5`}>
              <span className={`flex size-10 items-center justify-center rounded-[10px] text-white ${tile}`}>
                <Icon className="size-5" strokeWidth={1.75} />
              </span>
              <span className="mt-5 text-[17px] font-medium text-fg">{label}</span>
              <span className="mt-1 text-[14px] leading-snug text-fg-muted">{text}</span>
            </button>
          );
        })}
      </div>
      <div className="mt-4 grid grid-cols-3 gap-4">
        {quick.map(({ type, label, icon: Icon }) => (
          <button key={label} type="button" disabled={start.isPending} onClick={() => start.mutate(type)} className={`${card} flex h-15 items-center gap-3 rounded-xl px-4`}>
            <span className="flex size-8 items-center justify-center rounded-lg bg-raised text-fg-muted">
              <Icon className="size-4" strokeWidth={1.75} />
            </span>
            <span className="text-[15px] font-medium text-fg">{label}</span>
          </button>
        ))}
      </div>
      {start.error && <p className="mt-4 text-[13px] text-danger">Could not start a flow: {start.error.message}</p>}

      <div className="mt-14 mb-5 flex items-baseline justify-between">
        <h2 className="text-[17px] font-medium text-fg">Recents</h2>
        {(flows.data?.length ?? 0) > RECENTS && (
          <Link href="/flows" className="text-[13px] font-medium text-fg-muted hover:text-fg">
            All flows
          </Link>
        )}
      </div>
      {flows.error && <p className="text-[13px] text-danger">{flows.error.message}</p>}
      {flows.data?.length === 0 && (
        <div className={`${coverBox} flex aspect-auto h-32 items-center justify-center text-sm text-fg-subtle`}>Your flows will show here.</div>
      )}
      <div className="grid grid-cols-3 gap-x-4 gap-y-8">
        {flows.data?.slice(0, RECENTS).map((flow) => <FlowCard key={flow.id} flow={flow} now={now} />)}
      </div>
    </>
  );
}
