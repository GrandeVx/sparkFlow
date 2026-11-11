import { clipSpan, shortestClip, type ClipEdit } from '@spark-flow/core';

// What a Composition node's timeline does with a drag or a key: move a clip, or trim its start (`in`) or end (`out`).
export type Gesture = 'move' | 'in' | 'out';

// "0", "0:02", "1:05"; `precise` keeps tenths ("0:12.4").
export function formatTime(seconds: number, precise = false): string {
  if (seconds === 0 && !precise) return '0';
  // Rounded before it is split, so 59.97 reads 1:00.0, not 0:60.0.
  const value = precise ? Math.round(seconds * 10) / 10 : Math.floor(seconds);
  const minutes = Math.floor(value / 60);
  const rest = value - minutes * 60;
  const shown = precise ? rest.toFixed(1).padStart(4, '0') : String(rest).padStart(2, '0');
  return `${minutes}:${shown}`;
}

// The ruler's marks for a timeline `total` seconds long: at most six, a whole number of seconds apart (the marks
// read in whole seconds).
export function rulerTicks(total: number): number[] {
  const step = [1, 2, 5, 10, 15, 30, 60, 120, 300].find((one) => total / one <= 6) ?? 600;
  return Array.from({ length: Math.floor(total / step) + 1 }, (_, i) => i * step);
}

// `edits` with clip `from` moved to `to`.
export function moved(edits: readonly ClipEdit[], from: number, to: number): ClipEdit[] {
  const clip = edits[from];
  if (clip === undefined) return [...edits];
  const rest = edits.filter((_, i) => i !== from);
  const at = Math.max(0, Math.min(to, rest.length));
  return [...rest.slice(0, at), clip, ...rest.slice(at)];
}

// A clip's trim changed by `delta` seconds at its start or end, kept inside the clip and at least shortestClip
// long; to the hundredth of a second, and `out` null when it is the clip's end.
export function trimmed(edit: ClipEdit, duration: number, gesture: 'in' | 'out', delta: number): ClipEdit {
  const span = clipSpan(edit, duration);
  const round = (value: number) => Math.round(value * 100) / 100;
  if (gesture === 'in') return { ...edit, in: round(Math.max(0, Math.min(span.in + delta, span.out - shortestClip))) };
  const out = round(Math.min(duration, Math.max(span.out + delta, span.in + shortestClip)));
  return { ...edit, out: out >= duration ? null : out };
}

// Where a clip dragged `delta` seconds lands: the number of other clips whose middle is before its own.
export function dropIndex(lengths: readonly number[], index: number, delta: number): number {
  const starts = lengths.map((_, i) => lengths.slice(0, i).reduce((sum, one) => sum + one, 0));
  const middle = (starts[index] ?? 0) + (lengths[index] ?? 0) / 2 + delta;
  return lengths.filter((length, i) => i !== index && (starts[i] ?? 0) + length / 2 < middle).length;
}
