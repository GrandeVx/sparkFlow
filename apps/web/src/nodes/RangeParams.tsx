import type { RangeSpec } from '@spark-flow/core';
import { SlidersHorizontal } from 'lucide-react';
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

// A song's length: a slider over Studio's range, empty for Studio's default.
export function LengthControl({ id, params, spec }: { id: string; params: Params; spec: RangeSpec }) {
  const updateNode = useCanvas((state) => state.updateNode);
  const value = params['seconds'];
  const seconds = typeof value === 'number' ? value : null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`Length: ${seconds === null ? "Studio's default" : `${seconds} seconds`}`} className={trigger}>
          {seconds === null ? 'Auto' : `${seconds}s`}
        </button>
      </PopoverTrigger>
      <PopoverContent align="center" className="nodrag flex w-64 flex-col gap-2.5 p-3.5 text-[13px]">
        <span className="flex justify-between">
          <span className="text-fg-subtle">Length</span>
          <span className="font-medium tabular-nums">{seconds === null ? "Studio's default" : `${seconds} s`}</span>
        </span>
        <input
          type="range"
          aria-label="Length in seconds"
          min={spec.min}
          max={spec.max}
          step={1}
          value={seconds ?? spec.min}
          onChange={(event) => updateNode(id, { params: withValue(params, 'seconds', event.target.value) })}
          className="accent-fg"
        />
        <span className="flex justify-between text-xs text-fg-subtle tabular-nums">
          <span>{spec.min} s</span>
          {seconds !== null && (
            <button type="button" onClick={() => updateNode(id, { params: withValue(params, 'seconds', '') })} className="font-medium text-fg-muted hover:text-fg">
              Use default
            </button>
          )}
          <span>{spec.max} s</span>
        </span>
      </PopoverContent>
    </Popover>
  );
}

// Studio's sampling settings (or others, named by `title`) behind one button: a field per setting, empty for Studio's
// default (its placeholder).
export function SamplingControl({ id, params, ranges, title = 'Sampling settings' }: { id: string; params: Params; ranges: Record<string, RangeSpec>; title?: string }) {
  const updateNode = useCanvas((state) => state.updateNode);
  const entries = Object.entries(ranges).filter(([name]) => name !== 'seconds');
  if (entries.length === 0) return null;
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
        <span className="text-xs text-fg-subtle">Empty fields use Studio's defaults.</span>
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
      </PopoverContent>
    </Popover>
  );
}
