import type { FlowNode } from '../flow';
import type { ResolvedInputs } from '../inputs';
import type { ParamSpec } from '../options';
import type { StudioRequest } from '../studio';
import type { Capabilities } from '../studio';

export type Built = { ok: true; request: StudioRequest } | { ok: false; errors: string[] };
export type Adapter = (node: FlowNode, inputs: ResolvedInputs, caps: Capabilities) => Built;

// Connected text first, then the node's own prompt.
export function promptOf(node: FlowNode, inputs: ResolvedInputs): string {
  const texts = (inputs['prompt'] ?? []).flatMap((asset) => (asset.type === 'text' ? [asset.text] : []));
  return [...texts, node.prompt]
    .map((text) => text.trim())
    .filter((text) => text !== '')
    .join('\n\n');
}

export function pathsOf(inputs: ResolvedInputs, port: string): string[] {
  return (inputs[port] ?? []).flatMap((asset) => (asset.type === 'text' ? [] : [asset.path]));
}

// The node's value for `name`, or the default, checked against what Studio offers.
export function choose(node: FlowNode, name: string, spec: ParamSpec | undefined): string | number | Error {
  const value = node.params[name] ?? spec?.default ?? null;
  if (value === null) return new Error(`Studio offers no ${name} here`);
  const option = spec?.options.find((one) => one.value === value);
  return option?.value ?? new Error(`Studio does not offer ${name} ${String(value)}`);
}

// A whole number, or one written as digits (a text field's value).
export function seedOf(node: FlowNode): number | Error {
  const raw = node.params['seed'];
  const seed = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : raw;
  return typeof seed === 'number' && Number.isSafeInteger(seed) && seed >= 0
    ? seed
    : new Error('seed is a whole number from 0');
}

// Collects the errors among `values`; returns them, or the request built from the values.
export function settle<T extends Record<string, unknown>>(
  values: T,
  errors: readonly string[],
  build: (values: { [K in keyof T]: Exclude<T[K], Error> }) => StudioRequest,
): Built {
  const all = [...errors, ...Object.values(values).flatMap((value) => (value instanceof Error ? [value.message] : []))];
  return all.length > 0 ? { ok: false, errors: all } : { ok: true, request: build(values as { [K in keyof T]: Exclude<T[K], Error> }) };
}
