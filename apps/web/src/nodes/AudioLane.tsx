import { clipSpan, type TrackEdit } from '@spark-flow/core';
import { AudioLines } from 'lucide-react';
import { useEffect, useEffectEvent, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { fileUrl } from '../api/studio';
import { Waveform } from '../audio/Waveform';
import { formatTime, shownLength, trackDragged, trackKeyed, type Gesture } from './clipEdits';
import { LaneLevel } from './LaneLevel';

// `db`: the level it plays at, its own or its source's default.
export type TimelineTrack = { edit: TrackEdit; db: number; name: string; path: string | undefined; duration: number | undefined };

// The drag under way: what it does, from where, at what scale, and the track as it would be if let go now.
type Drag = { gesture: Gesture; x: number; perPx: number; start: TrackEdit; draft: TrackEdit };

const noSeek = () => undefined;

// One audio track under the video track, `scale` seconds wide: a block from its start, as long as the part that
// plays, with its waveform. Dragging the block moves it along the timeline, dragging its edges trims it; the arrow
// keys do the same; it cannot start past the video's end (`end`). What runs past the end is cut, as in the export.
// Its level beside it.
export function AudioLane({ track, scale, end, describedBy, onChange }: { track: TimelineTrack; scale: number; end: number; describedBy: string; onChange: (edit: TrackEdit) => void }) {
  const lane = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const { name, path, duration } = track;
  const edit = drag?.draft ?? track.edit;
  const length = shownLength(edit, duration);
  const percent = (seconds: number) => `${(seconds / scale) * 100}%`;
  const span = duration === undefined ? undefined : clipSpan(edit, duration);

  const begin = (gesture: Gesture) => (event: PointerEvent<HTMLElement>) => {
    // Neither the node moves nor the canvas pans.
    event.stopPropagation();
    const width = lane.current?.getBoundingClientRect().width ?? 0;
    if (event.button !== 0 || width === 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ gesture, x: event.clientX, perPx: scale / width, start: track.edit, draft: track.edit });
  };
  const onMove = useEffectEvent((event: globalThis.PointerEvent) => {
    if (drag !== null) setDrag({ ...drag, draft: trackDragged(drag.start, duration, drag.gesture, (event.clientX - drag.x) * drag.perPx, end) });
  });
  const onEnd = useEffectEvent(() => {
    if (drag === null) return;
    if (JSON.stringify(drag.draft) !== JSON.stringify(track.edit)) onChange(drag.draft);
    setDrag(null);
  });
  const dragging = drag !== null;
  useEffect(() => {
    if (!dragging) return;
    const end = () => onEnd();
    const move = (event: globalThis.PointerEvent) => onMove(event);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
  }, [dragging]);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const next = trackKeyed(edit, duration, event, end);
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    onChange(next);
  };

  const label =
    span === undefined
      ? `${name}, starts at ${formatTime(edit.start, true)}, length not known yet`
      : `${name}, starts at ${formatTime(edit.start, true)}, plays ${formatTime(span.in, true)} to ${formatTime(span.out, true)} of ${formatTime(duration ?? 0, true)}`;

  return (
    <div role="listitem" className="mt-0.5 flex h-8 items-center gap-1.5">
      <div ref={lane} className="relative h-full min-w-0 flex-1 overflow-hidden rounded-md">
        <div className="absolute inset-y-0" style={{ left: percent(edit.start), width: `calc(${percent(length)} - 2px)` }}>
          <button
            type="button"
            aria-label={label}
            aria-describedby={describedBy}
            onPointerDown={begin('move')}
            onKeyDown={onKeyDown}
            className={`group relative flex size-full cursor-grab items-center overflow-hidden rounded-md bg-port-audio text-[11px] font-medium text-white outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset active:cursor-grabbing ${
              duration === undefined || edit.mute ? 'opacity-60' : ''
            } ${drag?.gesture === 'move' ? 'ring-1 ring-white/70 ring-inset' : ''}`}
          >
            {/* The whole sound's waveform, shifted so the part that plays shows. */}
            {path && span && duration !== undefined && (
              <div
                aria-hidden
                className="pointer-events-none absolute inset-y-1 opacity-50"
                style={{ left: `${(-span.in / length) * 100}%`, width: `${(duration / length) * 100}%` }}
              >
                <Waveform url={fileUrl(path)} progress={1} played={false} onSeek={noSeek} />
              </div>
            )}
            <span className="relative flex min-w-0 items-center gap-1.5 px-2">
              <AudioLines className="size-3.5 shrink-0" strokeWidth={2} />
              <span className="truncate">{name}</span>
            </span>
            {duration !== undefined && (
              <>
                <span onPointerDown={begin('in')} className="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize rounded-l-md group-hover:bg-white/50" />
                <span onPointerDown={begin('out')} className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize rounded-r-md group-hover:bg-white/50" />
              </>
            )}
          </button>
        </div>
      </div>
      <LaneLevel name={name} level={{ db: track.db, mute: edit.mute }} onChange={(level) => onChange({ ...edit, mute: level.mute, db: edit.db === null && level.db === track.db ? null : level.db })} />
    </div>
  );
}
