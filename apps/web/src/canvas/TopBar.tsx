import { useReactFlow, useStore } from '@xyflow/react';
import { ChevronDown, CircleAlert, Cloud, CloudOff, House, LayoutGrid, LoaderCircle } from 'lucide-react';
import { useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { StatusChip } from '../status/StatusChip';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '../ui/Menu';
import { useCanvas, type SaveStatus } from './store';

const pill = 'absolute top-4 z-10 flex h-12 items-center rounded-xl border border-line bg-node text-[15px] font-medium shadow-float';

// Top left: the product's name, a menu back to Home and Flows, and the flow's name, editable in place.
export function TitlePill() {
  const [, navigate] = useLocation();
  const name = useCanvas((state) => state.meta?.name ?? '');
  const setName = useCanvas((state) => state.setName);
  const [draft, setDraft] = useState<string | null>(null);
  // Escape blurs the field too: its blur must not save.
  const cancelled = useRef(false);
  const commit = () => {
    if (draft !== null && !cancelled.current) setName(draft.trim() || 'Untitled flow');
    cancelled.current = false;
    setDraft(null);
  };
  return (
    <div className={`${pill} left-4`}>
      <Menu>
        <MenuTrigger asChild>
          <button
            type="button"
            className="ml-1.5 flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-fg hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none data-[state=open]:bg-hover"
          >
            Spark Flow
            <ChevronDown className="size-4 text-fg-subtle" />
          </button>
        </MenuTrigger>
        <MenuContent align="start">
          <MenuItem icon={<House />} onSelect={() => navigate('/')}>
            Home
          </MenuItem>
          <MenuItem icon={<LayoutGrid />} onSelect={() => navigate('/flows')}>
            All flows
          </MenuItem>
        </MenuContent>
      </Menu>
      <span className="ml-1.5 h-full w-px bg-line" />
      <input
        aria-label="Flow name"
        value={draft ?? name}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key === 'Escape') {
            cancelled.current = true;
            event.currentTarget.blur();
          }
        }}
        className="mx-2 h-8 max-w-80 min-w-16 rounded-md bg-transparent px-2 text-fg outline-none field-sizing-content hover:bg-hover focus:bg-hover focus-visible:ring-2 focus-visible:ring-focus"
      />
    </div>
  );
}

const statusView: Record<SaveStatus, { label: string; icon: typeof Cloud }> = {
  saved: { label: 'Saved', icon: Cloud },
  saving: { label: 'Saving', icon: LoaderCircle },
  offline: { label: 'Offline', icon: CloudOff },
  failed: { label: 'Not saved', icon: CircleAlert },
};

// Top right: the Spark's status, save status and zoom.
export function ViewPill() {
  const status = useCanvas((state) => state.saveStatus);
  const error = useCanvas((state) => state.saveError);
  const zoom = useStore((state) => state.transform[2]);
  const { zoomIn, zoomOut, zoomTo, fitView } = useReactFlow();
  const { label, icon: Icon } = statusView[status];
  return (
    <div className={`${pill} right-4 px-1.5`}>
      <StatusChip />
      <span className="mx-1 h-6 w-px bg-line" />
      <span
        role="status"
        className={`flex items-center gap-2 px-2.5 text-[13px] ${status === 'offline' || status === 'failed' ? 'text-danger' : 'text-fg-muted'}`}
      >
        <Icon className={`size-4 ${status === 'saving' ? 'animate-spin' : ''}`} strokeWidth={1.75} />
        {status === 'failed' && error ? `${label}: ${error}` : label}
      </span>
      <span className="mx-1 h-6 w-px bg-line" />
      <Menu>
        <MenuTrigger asChild>
          <button
            type="button"
            aria-label="Zoom"
            className="flex h-9 items-center gap-1.5 rounded-lg px-2.5 tabular-nums hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none"
          >
            {Math.round(zoom * 100)}%
            <ChevronDown className="size-4 text-fg-subtle" />
          </button>
        </MenuTrigger>
        <MenuContent align="end">
          <MenuItem onSelect={() => void zoomIn()}>Zoom in</MenuItem>
          <MenuItem onSelect={() => void zoomOut()}>Zoom out</MenuItem>
          <MenuItem onSelect={() => void zoomTo(1)}>Zoom to 100%</MenuItem>
          <MenuItem onSelect={() => void fitView({ padding: 0.2 })}>Zoom to fit</MenuItem>
        </MenuContent>
      </Menu>
    </div>
  );
}
