import { ChevronDown, Play, SkipForward } from 'lucide-react';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '../ui/Menu';

// Run and its dropdown. Running arrives with the runner UI; for now both do nothing.
export function RunButton() {
  return (
    <div className="nodrag flex h-7 shrink-0 items-center rounded-md bg-light text-[13px] font-medium text-on-light">
      <button type="button" className="h-full rounded-l-md pr-2 pl-2.5 focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none">
        Run
      </button>
      <span className="h-3.5 w-px bg-on-light/20" />
      <Menu>
        <MenuTrigger asChild>
          <button
            type="button"
            aria-label="More ways to run"
            className="flex h-full items-center rounded-r-md pr-1.5 pl-1 focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none"
          >
            <ChevronDown className="size-3.5" strokeWidth={2} />
          </button>
        </MenuTrigger>
        <MenuContent align="end">
          <MenuItem icon={<Play />}>Run</MenuItem>
          <MenuItem icon={<SkipForward />}>Run from here</MenuItem>
        </MenuContent>
      </Menu>
    </div>
  );
}
