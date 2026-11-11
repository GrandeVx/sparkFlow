import { clipSpan, shortestClip, type ClipEdit, type TrackEdit } from '@spark-flow/core';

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
export function trimmed<T extends ClipEdit>(edit: T, duration: number, gesture: 'in' | 'out', delta: number): T {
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

// Studio's length for a clip it was not told the length of; drawn so until the clip's length is read.
const unknownLength = 5;
// How far an arrow key trims, in seconds.
const keyStep = 0.1;

// A clip's length on the timeline: its trimmed part.
export function shownLength(edit: ClipEdit, duration: number | undefined): number {
  if (duration === undefined) return unknownLength;
  const span = clipSpan(edit, duration);
  return span.out - span.in;
}

type DurationOf = (edit: ClipEdit) => number | undefined;

// The timeline `start` with clip `index` dragged `delta` seconds: moved, or trimmed at its start or end (a clip whose
// length is not known yet is not trimmed).
export function dragged(start: readonly ClipEdit[], index: number, gesture: Gesture, delta: number, durationOf: DurationOf): ClipEdit[] {
  if (gesture === 'move') return moved(start, index, dropIndex(start.map((edit) => shownLength(edit, durationOf(edit))), index, delta));
  return start.map((edit, i) => {
    const duration = durationOf(edit);
    return i === index && duration !== undefined ? trimmed(edit, duration, gesture, delta) : edit;
  });
}

// The timeline after a key on clip `index`: Left and Right move it; with Alt (Option) they trim its end, with Alt
// and Shift its start. Null for a key the timeline leaves alone.
export function keyed(
  edits: readonly ClipEdit[],
  index: number,
  key: { key: string; altKey: boolean; shiftKey: boolean },
  durationOf: DurationOf,
): ClipEdit[] | null {
  if (key.key !== 'ArrowLeft' && key.key !== 'ArrowRight') return null;
  const step = key.key === 'ArrowLeft' ? -1 : 1;
  return key.altKey ? dragged(edits, index, key.shiftKey ? 'in' : 'out', step * keyStep, durationOf) : moved(edits, index, index + step);
}

const round = (value: number) => Math.round(value * 100) / 100;

// An audio track dragged `delta` seconds: moved along the timeline (not before its start, nor so late that less than
// shortestClip of it is on a timeline `end` seconds long), or trimmed at its start or end (a sound whose length is
// not known yet is not trimmed). Its start moves with a trimmed start, so what still plays stays where it was.
export function trackDragged(track: TrackEdit, duration: number | undefined, gesture: Gesture, delta: number, end = Infinity): TrackEdit {
  const latest = Math.max(0, end - shortestClip);
  if (gesture === 'move') return { ...track, start: round(Math.min(latest, Math.max(0, track.start + delta))) };
  if (duration === undefined) return track;
  if (gesture === 'out') return trimmed(track, duration, 'out', delta);
  const before = clipSpan(track, duration).in;
  const cut = trimmed(track, duration, 'in', Math.min(Math.max(delta, -track.start), Math.max(0, latest - track.start)));
  return { ...cut, start: round(Math.max(0, track.start + cut.in - before)) };
}

// An audio track after a key: Left and Right move it; with Alt (Option) they trim its end, with Alt and Shift its
// start. Null for a key the lane leaves alone.
export function trackKeyed(track: TrackEdit, duration: number | undefined, key: { key: string; altKey: boolean; shiftKey: boolean }, end = Infinity): TrackEdit | null {
  if (key.key !== 'ArrowLeft' && key.key !== 'ArrowRight') return null;
  const step = (key.key === 'ArrowLeft' ? -1 : 1) * keyStep;
  return trackDragged(track, duration, key.altKey ? (key.shiftKey ? 'in' : 'out') : 'move', step, end);
}
