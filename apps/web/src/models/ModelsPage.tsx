import { useRef, useState, type KeyboardEvent } from 'react';
import { useSystemStatus } from '../api/system';
import { PageTitle } from '../shell/Shell';
import { StatsLink } from '../stats/StatsLink';
import { LlmSettingsSection } from './LlmSettingsSection';
import { TelaSection } from './TelaSection';
import { TopBar } from './TopBar';

type NativeTabId = 'video' | 'image' | 'llm';

const nativeTabs: readonly { id: NativeTabId; label: string }[] = [
  { id: 'video', label: 'H3 Video & Codecs' },
  { id: 'image', label: 'H3 Image' },
  { id: 'llm', label: 'LLM Endpoint' },
];

function Tabs({ active, onChange }: { active: NativeTabId; onChange(tab: NativeTabId): void }) {
  const refs = useRef<Partial<Record<NativeTabId, HTMLButtonElement | null>>>({});
  const onKeyDown = (event: KeyboardEvent) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (step === 0) return;
    const index = nativeTabs.findIndex((tab) => tab.id === active);
    const next = nativeTabs[(index + step + nativeTabs.length) % nativeTabs.length];
    if (next === undefined) return;
    onChange(next.id);
    refs.current[next.id]?.focus();
  };
  return (
    <div role="tablist" aria-label="Model categories" onKeyDown={onKeyDown} className="mb-8 flex gap-1 border-b border-line">
      {nativeTabs.map((tab) => {
        const selected = tab.id === active;
        return (
          <button
            key={tab.id}
            ref={(button) => {
              refs.current[tab.id] = button;
            }}
            type="button"
            role="tab"
            id={`models-tab-${tab.id}`}
            aria-selected={selected}
            aria-controls="models-panel"
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab.id)}
            className={`-mb-px flex h-10 items-center gap-1.5 border-b-2 px-3 text-[14px] font-medium focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none ${selected ? 'border-fg text-fg' : 'border-transparent text-fg-muted hover:text-fg'}`}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}

// Standalone native Models & Settings page: MiniMax-H3 (Tela C++/CUDA) weights & codecs + configurable LLM endpoints.
export function ModelsPage() {
  const system = useSystemStatus().data;
  const [active, setActive] = useState<NativeTabId>('video');
  const freeGb = system?.disk?.freeGb;
  const totalGb = system?.disk?.totalGb;
  return (
    <>
      <PageTitle aside={<span className="pb-2"><StatsLink /></span>}>Models & Settings</PageTitle>
      <TopBar free={freeGb} total={totalGb} page="https://huggingface.co/sfumato-ai/MiniMax-H3-INT4" />
      <Tabs active={active} onChange={setActive} />
      <div role="tabpanel" id="models-panel" aria-labelledby={`models-tab-${active}`} className="flex flex-col gap-10">
        {active === 'video' && <TelaSection kind="video" freeGb={freeGb} />}
        {active === 'image' && <TelaSection kind="image" freeGb={freeGb} />}
        {active === 'llm' && <LlmSettingsSection />}
      </div>
    </>
  );
}
