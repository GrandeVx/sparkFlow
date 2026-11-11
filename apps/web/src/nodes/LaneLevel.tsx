import { levelRange } from '@spark-flow/core';
import { Volume2, VolumeX } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/Popover';
import { Tooltip } from '../ui/Tooltip';

type Level = { db: number; mute: boolean };

const button =
  'flex h-6 items-center justify-center rounded-md text-[11px] font-medium text-fg-muted tabular-nums hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none data-[state=open]:bg-hover';
const shown = (db: number) => `${db > 0 ? '+' : ''}${db} dB`;

// A lane's level beside it on the timeline: mute, and its gain in dB behind a slider (`name` says whose, in words).
export function LaneLevel({ name, level, onChange }: { name: string; level: Level; onChange: (level: Level) => void }) {
  const Icon = level.mute ? VolumeX : Volume2;
  return (
    <div className="flex w-[76px] shrink-0 items-center gap-0.5">
      <Tooltip label={level.mute ? `Unmute ${name}` : `Mute ${name}`}>
        <button type="button" aria-label={`Mute ${name}`} aria-pressed={level.mute} onClick={() => onChange({ ...level, mute: !level.mute })} className={`${button} w-6`}>
          <Icon className={`size-3.5 ${level.mute ? 'text-fg-subtle' : ''}`} strokeWidth={1.75} />
        </button>
      </Tooltip>
      <Popover>
        <PopoverTrigger asChild>
          <button type="button" aria-label={`${name} level: ${shown(level.db)}`} className={`${button} min-w-0 flex-1 px-1 ${level.mute ? 'line-through opacity-60' : ''}`}>
            {shown(level.db)}
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="nodrag flex w-64 flex-col gap-2.5 p-3.5 text-[13px]">
          <span className="flex justify-between">
            <span className="text-fg-subtle">{name}</span>
            <span className="font-medium tabular-nums">{shown(level.db)}</span>
          </span>
          <input
            type="range"
            aria-label={`${name} level in dB`}
            min={levelRange.min}
            max={levelRange.max}
            step={0.5}
            value={level.db}
            onChange={(event) => onChange({ ...level, db: Number(event.target.value) })}
            className="accent-fg"
          />
          <span className="flex justify-between text-xs text-fg-subtle tabular-nums">
            <span>{levelRange.min} dB</span>
            {level.db !== 0 && (
              <button type="button" onClick={() => onChange({ ...level, db: 0 })} className="font-medium text-fg-muted hover:text-fg">
                Reset to 0 dB
              </button>
            )}
            <span>+{levelRange.max} dB</span>
          </span>
        </PopoverContent>
      </Popover>
    </div>
  );
}
