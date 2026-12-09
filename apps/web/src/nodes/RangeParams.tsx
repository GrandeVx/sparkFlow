import type { RangeSpec } from '@spark-flow/core';
import { SlidersHorizontal } from 'lucide-react';
import type { ReactNode } from 'react';
import { useCanvas } from '../canvas/store';
import type { NodeData } from '../flow/convert';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/Popover';
import { Tooltip } from '../ui/Tooltip';
import { trigger } from './ParamMenu';
import { icon } from './ParamsBar';

type Params = NodeData['params'];

// What each number param is called in words.
const labels: Record<string, string> = {
  seconds: 'Length',
  temperature: 'Temperature',
  top_p: 'Top P',
  top_k: 'Top K',
  steps: 'Steps',
  dit_cfg: 'Guidance (DiT)',
  ar_cfg: 'Guidance (AR)',
  denoise: 'Re-draw strength',
  cfg: 'Guidance (CFG)',
  modality: 'Lip-sync strength',
  seed: 'Seed',
};

// The node's params with `name` set to what a field holds: a number when it reads as one, left out when empty.
// The adapter checks the range when the node runs and says what is wrong.
function withValue(params: Params, name: string, raw: string): Params {
  const rest = Object.fromEntries(Object.entries(params).filter(([key]) => key !== name));
  if (raw.trim() === '') return rest;
  const value = Number(raw);
  return { ...rest, [name]: Number.isNaN(value) ? raw : value };
}

const shownValue = (params: Params, name: string) => {
  const value = params[name];
  return typeof value === 'number' || typeof value === 'string' ? String(value) : '';
};

// A song's length (or another number, named by `name` and `label`, in `unit`): a slider over Studio's range, empty for
// Studio's default, which the button shows when Studio says what it is.
type SliderProps = { id: string; params: Params; spec: RangeSpec; name?: string; label?: string; unit?: string; step?: number };
export function LengthControl({ id, params, spec, name = 'seconds', label = 'Length', unit = 's', step = 1 }: SliderProps) {
  const updateNode = useCanvas((state) => state.updateNode);
  const own = params[name];
  const value = typeof own === 'number' ? own : null;
  const shown = value ?? spec.default;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`${label}: ${value === null ? "Studio's default" : `${value} ${unit}`}`} className={trigger}>
          {shown === null ? 'Auto' : `${shown}${unit === 's' ? '' : ' '}${unit}`}
        </button>
      </PopoverTrigger>
      <PopoverContent align="center" className="nodrag flex w-64 flex-col gap-2.5 p-3.5 text-[13px]">
        <span className="flex justify-between">
          <span className="text-fg-subtle">{label}</span>
          <span className="font-medium tabular-nums">{value === null ? "Studio's default" : `${value} ${unit}`}</span>
        </span>
        <input
          type="range"
          aria-label={`${label} in ${unit === 's' ? 'seconds' : unit}`}
          min={spec.min}
          max={spec.max}
          step={step}
          value={shown ?? spec.min}
          onChange={(event) => updateNode(id, { params: withValue(params, name, event.target.value) })}
          className="accent-fg"
        />
        <span className="flex justify-between text-xs text-fg-subtle tabular-nums">
          <span>
            {spec.min} {unit}
          </span>
          {value !== null && (
            <button type="button" onClick={() => updateNode(id, { params: withValue(params, name, '') })} className="font-medium text-fg-muted hover:text-fg">
              Use default
            </button>
          )}
          <span>
            {spec.max} {unit}
          </span>
        </span>
      </PopoverContent>
    </Popover>
  );
}

// Studio's sampling settings (or others, named by `title`) behind one button: a field per setting, empty for Studio's
// default (its placeholder), unless `note` says otherwise; `children` below them.
type SamplingProps = { id: string; params: Params; ranges: Record<string, RangeSpec>; title?: string; note?: string; children?: ReactNode };
export function SamplingControl({ id, params, ranges, title = 'Sampling settings', note = "Empty fields use Studio's defaults.", children }: SamplingProps) {
  const updateNode = useCanvas((state) => state.updateNode);
  const entries = Object.entries(ranges).filter(([name]) => name !== 'seconds');
  if (entries.length === 0 && !children) return null;
  return (
    <Popover>
      <Tooltip label={title}>
        <PopoverTrigger asChild>
          <button type="button" aria-label={title} className={`${icon} data-[state=open]:bg-hover`}>
            <SlidersHorizontal className="size-4" strokeWidth={1.75} />
          </button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent align="center" className="nodrag flex w-64 flex-col gap-2 p-3.5 text-[13px]">
        <span className="text-xs text-fg-subtle">{note}</span>
        {entries.map(([name, spec]) => (
          <label key={name} className="flex items-center justify-between gap-3">
            <span className="text-fg-muted">{labels[name] ?? name}</span>
            <input
              type="number"
              inputMode="decimal"
              min={spec.min}
              max={spec.max}
              step={spec.integer ? 1 : 0.05}
              placeholder={spec.default === null ? '' : String(spec.default)}
              value={shownValue(params, name)}
              onChange={(event) => updateNode(id, { params: withValue(params, name, event.target.value) })}
              className="h-8 w-24 rounded-md bg-hover px-2 text-right text-fg tabular-nums outline-none placeholder:text-fg-subtle focus-visible:ring-2 focus-visible:ring-focus"
            />
          </label>
        ))}
        {children}
      </PopoverContent>
    </Popover>
  );
}
