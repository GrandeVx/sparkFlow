import { ltxVariants, modelGroups } from '@spark-flow/core';
import { useQuery } from '@tanstack/react-query';
import { useRef, useState, type KeyboardEvent } from 'react';
import { useStudioInstall } from '../api/install';
import { useHfToken, usePackages } from '../api/packages';
import { capabilitiesQuery, discoverQuery, useLlmProviders, useSoundState, useStorage } from '../api/studio';
import { PageTitle } from '../shell/Shell';
import { StatsLink } from '../stats/StatsLink';
import { LtxSection } from './LtxSection';
import { StudioCard } from './StudioCard';
import { TelaSection } from './TelaSection';
import { tabCounts, tabs, type TabId } from './tabs';
import { TopBar } from './TopBar';

// Where LTX-2.5's licence is accepted: the official build's repository once the server names it.
const lightricks = 'https://huggingface.co/Lightricks';

// The tabs, one per kind of model, with how many each holds; arrow keys move between them.
function Tabs({ active, counts, onChange }: { active: TabId; counts: Record<TabId, number>; onChange(tab: TabId): void }) {
  const refs = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({});
  const onKeyDown = (event: KeyboardEvent) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (step === 0) return;
    const index = tabs.findIndex((tab) => tab.id === active);
    const next = tabs[(index + step + tabs.length) % tabs.length];
    if (next === undefined) return;
    onChange(next.id);
    refs.current[next.id]?.focus();
  };
  return (
    <div role="tablist" aria-label="Kinds of model" onKeyDown={onKeyDown} className="mb-8 flex gap-1 border-b border-line">
      {tabs.map((tab) => {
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
            <span className={`text-xs tabular-nums ${selected ? 'text-fg-muted' : 'text-fg-subtle'}`}>{counts[tab.id]}</span>
          </button>
        );
      })}
    </div>
  );
}

// Every model, a tab per kind: a card each with its image, what it does, its state and one action. Studio's models
// install through Studio's own installer; LTX-2.5's builds through our server. Free disk and the Hugging Face token
// stay at the top.
export function ModelsPage() {
  const caps = useQuery(capabilitiesQuery);
  const discover = useQuery(discoverQuery);
  const sound = useSoundState().data;
  const providers = useLlmProviders();
  const storage = useStorage().data;
  const job = useStudioInstall();
  const tokenSet = useHfToken().data?.set === true;
  const official = usePackages().data?.find((one) => one.variant === 'official');
  const [active, setActive] = useState<TabId>('video');
  const error = caps.error ?? discover.error;
  const groups = caps.data && discover.data ? modelGroups({ caps: caps.data, discover: discover.data, sound, providers }) : null;
  const tab = tabs.find((one) => one.id === active) ?? tabs[0];
  const shown = (groups ?? []).filter((group) => tab?.groups.includes(group.id));
  const freeGb = storage?.free_gb ?? undefined;
  return (
    <>
      <PageTitle aside={<span className="pb-2"><StatsLink /></span>}>Models</PageTitle>
      <TopBar free={freeGb} total={storage?.total_gb ?? undefined} page={official?.repo ? `https://huggingface.co/${official.repo}` : lightricks} />
      <Tabs active={active} counts={tabCounts(groups ?? [], { video: ltxVariants.length + 2, image: 1 })} onChange={setActive} />
      <div role="tabpanel" id="models-panel" aria-labelledby={`models-tab-${active}`} className="flex flex-col gap-10">
        {active === 'video' && <TelaSection kind="video" freeGb={freeGb} />}
        {active === 'video' && <LtxSection tokenSet={tokenSet} freeGb={freeGb} />}
        {active === 'image' && <TelaSection kind="image" freeGb={freeGb} />}
        {error && <p className="text-[13px] text-danger">Could not read Studio’s catalogue: {error.message}</p>}
        {!groups && !error && <p className="text-sm text-fg-subtle">Reading Studio’s catalogue…</p>}
        {groups && shown.length === 0 && active !== 'video' && <p className="text-sm text-fg-subtle">Studio has no models of this kind.</p>}
        {shown.map((group) => (
          <section key={group.id}>
            {(active === 'video' || shown.length > 1 || (tab?.groups.length ?? 0) > 1) && (
              <h2 className="mb-3 text-[17px] font-medium text-fg">{active === 'video' ? 'In Studio' : group.label}</h2>
            )}
            <div className="grid grid-cols-3 items-start gap-4">
              {group.models.map((model) => (
                <StudioCard
                  key={model.id}
                  group={group.id}
                  model={model}
                  job={job}
                  freeGb={freeGb}
                  provider={group.id === 'llm' ? providers?.find((one) => one.id === model.id) : undefined}
                />
              ))}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}
