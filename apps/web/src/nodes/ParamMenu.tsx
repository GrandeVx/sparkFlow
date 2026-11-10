import type { ParamSpec } from '@spark-flow/core';
import type { NodeData } from '../flow/convert';
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from '../ui/Menu';

export type Value = NodeData['params'][string];

export const trigger =
  'flex h-8 items-center rounded-lg px-2.5 text-[13px] font-medium text-fg hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:text-fg-subtle data-[state=open]:bg-hover';

// One param as a compact button showing its value, opening a menu of the values Studio offers.
// `label` names the param in words ("Duration"); screen readers hear it with the current value.
export function ParamMenu({ label, spec, value, onChange }: { label: string; spec: ParamSpec; value: Value | null; onChange: (value: Value) => void }) {
  const current = spec.options.find((option) => option.value === value);
  return (
    <Menu>
      <MenuTrigger asChild>
        <button type="button" aria-label={`${label}: ${current?.label ?? 'none'}`} disabled={spec.options.length === 0} className={trigger}>
          {current?.label ?? 'None'}
        </button>
      </MenuTrigger>
      <MenuContent align="center">
        <MenuRadioGroup
          value={String(value ?? '')}
          onValueChange={(picked) => {
            const option = spec.options.find((one) => String(one.value) === picked);
            if (option) onChange(option.value);
          }}
        >
          {spec.options.map((option) => (
            <MenuRadioItem key={String(option.value)} value={String(option.value)} note={option.note}>
              {option.label}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}
