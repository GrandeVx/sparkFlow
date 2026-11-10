import type { FlowNode } from '../flow';
import type { ResolvedInputs } from '../inputs';
import { paramValue, type ParamSpec, type RangeSpec } from '../options';
import type { Capabilities, StudioRequest } from '../studio';

export type Built = { ok: true; request: StudioRequest } | { ok: false; errors: string[] };
export type Adapter = (node: FlowNode, inputs: ResolvedInputs, caps: Capabilities) => Built;

export function textsOf(inputs: ResolvedInputs, port: string): string[] {
  return (inputs[port] ?? []).flatMap((asset) => (asset.type === 'text' ? [asset.text] : []));
}

// Connected text first, then the node's own prompt.
export function promptOf(node: FlowNode, inputs: ResolvedInputs, port = 'prompt'): string {
  return joined([...textsOf(inputs, port), node.prompt]);
}

export function joined(texts: readonly string[]): string {
  return texts
    .map((text) => text.trim())
    .filter((text) => text !== '')
    .join('\n\n');
}

export function pathsOf(inputs: ResolvedInputs, port: string): string[] {
  return (inputs[port] ?? []).flatMap((asset) => (asset.type === 'text' ? [] : [asset.path]));
}

// The node's value for `name` (see paramValue), or why there is none.
export function choose(node: FlowNode, name: string, spec: ParamSpec | undefined): string | number | Error {
  return paramValue(node.params, name, spec) ?? new Error(`Studio offers no ${name} here`);
}

// A whole number, or one written as digits (a text field's value).
export function seedOf(node: FlowNode): number | Error {
  const raw = node.params['seed'];
  const seed = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : raw;
  return typeof seed === 'number' && Number.isSafeInteger(seed) && seed >= 0
    ? seed
    : new Error('seed is a whole number from 0');
}

// The node's number for `name` within Studio's range, or undefined when it has none (Studio then uses its default).
// A text field's value counts when it reads as a number.
export function rangeValue(node: FlowNode, name: string, spec: RangeSpec | undefined): number | undefined | Error {
  const raw = node.params[name];
  if (raw === undefined || raw === '' || spec === undefined) return undefined;
  const value = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
  const fits = typeof value === 'number' && value >= spec.min && value <= spec.max && (!spec.integer || Number.isInteger(value));
  return fits ? value : new Error(`${name} is ${spec.integer ? 'a whole number' : 'a number'} from ${spec.min} to ${spec.max}`);
}

// The node's value for each number param of `ranges` (see rangeValue).
export function sampled(node: FlowNode, ranges: Record<string, RangeSpec>): Record<string, number | undefined | Error> {
  return Object.fromEntries(Object.entries(ranges).map(([name, spec]) => [name, rangeValue(node, name, spec)]));
}

// The defined ones among `values`.
export function defined<T>(values: Record<string, T | undefined>): Record<string, T> {
  return Object.fromEntries(Object.entries(values).filter((entry): entry is [string, T] => entry[1] !== undefined));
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
