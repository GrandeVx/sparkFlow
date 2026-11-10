import type { ParamSpec } from '@spark-flow/core';
import { ChevronDown, Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { useCanvas } from '../canvas/store';
import type { NodeData } from '../flow/convert';

type Value = NodeData['params'][string];

// The value a param shows: the node's own, else Studio's default.
export function paramValue(params: NodeData['params'], key: string, spec: ParamSpec): Value | null {
  const own = params[key];
  return own !== undefined && spec.options.some((option) => option.value === own) ? own : spec.default;
}

function ParamSelect({ name, spec, value, onChange }: { name: string; spec: ParamSpec; value: Value | null; onChange: (value: Value) => void }) {
  return (
    <label className="relative flex items-center rounded-lg hover:bg-hover">
      <span className="sr-only">{name}</span>
      <select
        value={String(value ?? '')}
        disabled={spec.options.length === 0}
        onChange={(event) => {
          const picked = spec.options.find((option) => String(option.value) === event.target.value);
          if (picked) onChange(picked.value);
        }}
        className="nodrag h-8 cursor-pointer appearance-none bg-transparent pr-6 pl-2.5 text-[13px] font-medium text-fg outline-none field-sizing-content focus-visible:ring-2 focus-visible:ring-focus disabled:text-fg-subtle"
      >
        {spec.options.length === 0 && <option value="">None available</option>}
        {spec.options.map((option) => (
          <option key={String(option.value)} value={String(option.value)} className="bg-raised">
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-1.5 size-3.5 text-fg-subtle" />
    </label>
  );
}

// The compact bar under a selected node: its params as selects, then node actions.
export function ParamsBar({ id, params, specs, children }: { id: string; params: NodeData['params']; specs: Record<string, ParamSpec>; children?: ReactNode }) {
  const updateNode = useCanvas((state) => state.updateNode);
  const removeNode = useCanvas((state) => state.removeNode);
  const entries = Object.entries(specs);
  return (
    <div className="nodrag flex h-11 items-center gap-0.5 rounded-xl border border-line bg-node px-1.5 whitespace-nowrap shadow-float">
      {entries.map(([key, spec]) => (
        <ParamSelect
          key={key}
          name={key}
          spec={spec}
          value={paramValue(params, key, spec)}
          onChange={(value) => updateNode(id, { params: { ...params, [key]: value } })}
        />
      ))}
      {children}
      {(entries.length > 0 || children) && <span className="mx-1 h-5 w-px bg-line-strong" />}
      <button
        type="button"
        aria-label="Delete node"
        onClick={() => removeNode(id)}
        className="flex size-8 items-center justify-center rounded-lg text-fg-muted hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none"
      >
        <Trash2 className="size-4" strokeWidth={1.75} />
      </button>
    </div>
  );
}
