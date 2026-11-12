import { shortestTrim, trimSpanOf, type TrimMedia, type TrimSpan } from '@spark-flow/core';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { fileUrl } from '../api/studio';
import { Waveform } from '../audio/Waveform';

const button =
  'rounded-md px-1.5 py-0.5 font-medium text-fg-muted hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:opacity-50';
const field =
  'nodrag h-6 w-16 rounded-md bg-hover/50 px-1.5 text-right text-xs text-fg tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-focus/60';
// Two range inputs over one track: only their thumbs (bars the track's height) take the pointer.
const handle =
  'nodrag pointer-events-none absolute inset-0 h-full w-full appearance-none bg-transparent focus-visible:outline-none disabled:opacity-50 [&::-moz-range-thumb]:pointer-events-auto [&::-moz-range-thumb]:h-6 [&::-moz-range-thumb]:w-1.5 [&::-moz-range-thumb]:cursor-ew-resize [&::-moz-range-thumb]:rounded-sm [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-fg [&::-webkit-slider-thumb]:pointer-events-auto [&::-webkit-slider-thumb]:h-6 [&::-webkit-slider-thumb]:w-1.5 [&::-webkit-slider-thumb]:cursor-ew-resize [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-sm [&::-webkit-slider-thumb]:bg-fg focus-visible:[&::-webkit-slider-thumb]:ring-2 focus-visible:[&::-webkit-slider-thumb]:ring-focus';
const time = (seconds: number) => `${seconds.toFixed(2)} s`;
const blurOnEnter = (event: KeyboardEvent<HTMLInputElement>) => event.key === 'Enter' && event.currentTarget.blur();

type Props = { clip: string; media: TrimMedia; duration: number | undefined; span: TrimSpan; onChange: (span: TrimSpan) => void };

// Which part of the connected clip or sound a Trim node cuts: two handles over the input's length (`duration`, unknown
// until it is probed), over its waveform for a sound and beside a small muted preview (at the handle last moved) for a
// clip; the times as numbers; and First, Last (N seconds) and Whole. Last keeps the last N seconds whatever the input's
// length when it is cut (a chip says so); a drag or a typed time sets fixed times again. A drag is stored once it is
// let go; the cut itself is made on Run.
export function TrimRange({ clip, media, duration, span, onChange }: Props) {
  const length = duration ?? 0;
  const { from } = span;
  const last = typeof from === 'object' ? from.last : undefined;
  const start = from === 'start' ? 0 : typeof from === 'number' ? Math.min(from, length) : Math.max(0, length - from.last);
  const end = span.to === 'end' ? length : Math.min(span.to, length);
  const [draft, setDraft] = useState<readonly [number, number] | null>(null);
  const [a, b] = draft ?? [start, end];
  const [seconds, setSeconds] = useState(5);
  const [seek, setSeek] = useState(start);
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const player = video.current;
    if (player !== null && player.readyState > 0) player.currentTime = seek;
  }, [seek]);

  const set = (from: number, to: number) => onChange(trimSpanOf(Math.max(0, from), Math.min(to, duration ?? to), duration));
  const release = () => {
    if (draft === null) return;
    setDraft(null);
    set(draft[0], draft[1]);
  };
  const drag = (next: readonly [number, number], at: number) => {
    setDraft(next);
    setSeek(at);
  };
  const known = duration !== undefined;
  const fraction = (value: number) => (length > 0 ? value / length : 0);
  const typed = (value: string, other: number, which: 'start' | 'end') => {
    const read = Number(value);
    if (value.trim() === '' || !Number.isFinite(read)) return;
    if (which === 'start') set(Math.min(read, other - shortestTrim), other);
    else set(other, Math.max(read, other + shortestTrim));
  };

  return (
    <div className="flex flex-col gap-2 border-t border-line px-4 py-3 text-xs text-fg-subtle tabular-nums">
      <div className="flex items-center gap-3">
        {media === 'video' && (
          <video
            ref={video}
            src={fileUrl(clip)}
            muted
            playsInline
            preload="metadata"
            onLoadedMetadata={(event) => {
              event.currentTarget.currentTime = seek;
            }}
            className="aspect-video w-24 shrink-0 rounded-md bg-media object-cover"
          />
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="relative flex h-6 items-center">
            {media === 'audio' ? (
              <Waveform url={fileUrl(clip)} range={[fraction(a), fraction(b)]} played />
            ) : (
              <div className="relative h-1.5 w-full rounded-full bg-hover">
                <div className="absolute inset-y-0 rounded-full bg-fg-muted" style={{ left: `${fraction(a) * 100}%`, width: `${(fraction(b) - fraction(a)) * 100}%` }} />
              </div>
            )}
            <input
              type="range"
              aria-label="Start of the cut in seconds"
              min={0}
              max={length}
              step={0.01}
              value={a}
              disabled={!known}
              onChange={(event) => drag([Math.min(Number(event.target.value), b - shortestTrim), b], Number(event.target.value))}
              onPointerUp={release}
              onKeyUp={release}
              onBlur={release}
              className={handle}
            />
            <input
              type="range"
              aria-label="End of the cut in seconds"
              min={0}
              max={length}
              step={0.01}
              value={b}
              disabled={!known}
              onChange={(event) => drag([a, Math.max(Number(event.target.value), a + shortestTrim)], Number(event.target.value))}
              onPointerUp={release}
              onKeyUp={release}
              onBlur={release}
              className={handle}
            />
          </div>
          <div className="flex justify-between">
            <span>{time(a)}</span>
            <span>{known ? `${time(b - a)} of ${time(length)}` : 'Reading the length…'}</span>
            <span>{time(b)}</span>
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {last !== undefined && (
            <span title="Follows the input's end when it is made again; drag a handle for fixed times" className="rounded-md bg-hover px-1.5 py-0.5 font-medium text-fg">
              Last {last} s
            </span>
          )}
          <label className="flex items-center gap-1">
            Start
            <input key={`a${start}`} type="number" min={0} step={0.01} defaultValue={start.toFixed(2)} disabled={!known} onBlur={(event) => typed(event.target.value, end, 'start')} onKeyDown={blurOnEnter} className={field} />
          </label>
          <label className="flex items-center gap-1">
            End
            <input key={`b${end}`} type="number" min={0} step={0.01} defaultValue={end.toFixed(2)} disabled={!known} onBlur={(event) => typed(event.target.value, start, 'end')} onKeyDown={blurOnEnter} className={field} />
          </label>
        </div>
        <div className="flex items-center gap-0.5">
          <button type="button" disabled={!known} onClick={() => set(0, Math.min(seconds, length))} className={button}>
            First {seconds} s
          </button>
          <button type="button" aria-pressed={last === seconds} onClick={() => onChange({ from: { last: seconds }, to: 'end' })} className={`${button} ${last === seconds ? 'text-fg' : ''}`}>
            Last {seconds} s
          </button>
          <input
            type="number"
            aria-label="Seconds for First and Last"
            min={shortestTrim}
            step={0.5}
            key={seconds}
            defaultValue={seconds}
            onBlur={(event) => {
              const read = Number(event.target.value);
              setSeconds(event.target.value.trim() !== '' && Number.isFinite(read) && read >= shortestTrim ? Math.round(read * 100) / 100 : seconds);
            }}
            onKeyDown={blurOnEnter}
            className={`${field} w-12`}
          />
          <button type="button" aria-pressed={span.from === 'start' && span.to === 'end'} disabled={!known} onClick={() => set(0, length)} className={button}>
            Whole
          </button>
        </div>
      </div>
    </div>
  );
}
