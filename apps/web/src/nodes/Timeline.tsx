import { clipSpan, withTimeline, type ClipEdit } from '@spark-flow/core';
import { AudioLines } from 'lucide-react';
import { useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { fileUrl } from '../api/studio';
import { useCanvas } from '../canvas/store';
import type { NodeData } from '../flow/convert';
import { mediaInputs } from './layout';
import { MediaInputs } from './PortHandle';
import { dropIndex, formatTime, moved, rulerTicks, trimmed, type Gesture } from './clipEdits';

export type TimelineClip = { edit: ClipEdit; name: string; path: string | undefined; duration: number | undefined };
export type Soundtrack = { name: string; duration: number | undefined; song: boolean };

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

// The drag under way: what it does to which clip, from where, at what scale (frozen, so a trimmed edge stays under
// the pointer), and the timeline as it would be if let go now.
type Drag = { gesture: Gesture; index: number; x: number; perPx: number; scale: number; start: ClipEdit[]; draft: ClipEdit[] };

const empty = 'flex h-full items-center rounded-md border border-dashed border-line-strong px-2 text-[11px] text-fg-subtle';

// A Composition node's timeline, as in the reference: a ruler, the video track with a block per clip sized by its
// trimmed length, and the audio track with the soundtrack. Dragging a block moves it, dragging its edges trims it;
// the arrow keys do the same. Its inputs sit beside their tracks. Kept to TIMELINE_HEIGHT (layout.ts).
export function Timeline({ id, params, clips, soundtrack }: { id: string; params: NodeData['params']; clips: TimelineClip[]; soundtrack: Soundtrack | undefined }) {
  const updateNode = useCanvas((state) => state.updateNode);
  const help = useId();
  const track = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const byNode = new Map(clips.map((clip) => [clip.edit.node, clip]));
  const durationOf = (edit: ClipEdit) => byNode.get(edit.node)?.duration;
  const lengthsOf = (edits: readonly ClipEdit[]) => edits.map((edit) => shownLength(edit, durationOf(edit)));
  const edits = drag?.draft ?? clips.map((clip) => clip.edit);
  const lengths = lengthsOf(edits);
  const total = lengths.reduce((sum, one) => sum + one, 0);
  const scale = Math.max(drag?.scale ?? total, 1);
  const percent = (seconds: number) => `${(seconds / scale) * 100}%`;

  const commit = (next: ClipEdit[]) => {
    if (JSON.stringify(next) !== JSON.stringify(clips.map((clip) => clip.edit))) updateNode(id, { params: withTimeline(params, next) });
  };
  const changed = (start: ClipEdit[], index: number, gesture: Gesture, delta: number): ClipEdit[] => {
    if (gesture === 'move') return moved(start, index, dropIndex(lengthsOf(start), index, delta));
    return start.map((edit, i) => {
      const duration = durationOf(edit);
      return i === index && duration !== undefined ? trimmed(edit, duration, gesture, delta) : edit;
    });
  };

  const begin = (gesture: Gesture, index: number) => (event: PointerEvent<HTMLElement>) => {
    // Neither the node moves nor the canvas pans.
    event.stopPropagation();
    const width = track.current?.getBoundingClientRect().width ?? 0;
    if (event.button !== 0 || width === 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ gesture, index, x: event.clientX, perPx: scale / width, scale, start: edits, draft: edits });
  };
  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    if (drag === null) return;
    setDrag({ ...drag, draft: changed(drag.start, drag.index, drag.gesture, (event.clientX - drag.x) * drag.perPx) });
  };
  // When the pointer is let go (or the browser takes it back), the captured pointer is released.
  const end = () => {
    if (drag === null) return;
    commit(drag.draft);
    setDrag(null);
  };

  const onKeyDown = (index: number, node: string) => (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    event.stopPropagation();
    const step = event.key === 'ArrowLeft' ? -1 : 1;
    commit(event.altKey ? changed(edits, index, event.shiftKey ? 'in' : 'out', step * keyStep) : moved(edits, index, index + step));
    // A moved block is a moved element, which loses the focus.
    requestAnimationFrame(() => track.current?.querySelector<HTMLElement>(`[data-clip="${CSS.escape(node)}"]`)?.focus());
  };

  const starts = lengths.map((_, i) => lengths.slice(0, i).reduce((sum, one) => sum + one, 0));
  // A song is cut to the export's length; anything else is not used, and says so across the track.
  const song = !soundtrack?.song || soundtrack.duration === undefined || total === 0 ? scale : Math.min(soundtrack.duration, total);

  return (
    <div className="nodrag nopan relative border-t border-line px-3 pt-2 pb-2.5" onPointerMove={onPointerMove} onLostPointerCapture={end}>
      <div aria-hidden className="relative mb-1 h-4 overflow-hidden text-[10px] leading-4 text-fg-subtle tabular-nums">
        {/* A mark too near the end would have its time cut off. */}
        {rulerTicks(scale).filter((tick) => tick / scale <= 0.92).map((tick) => (
          <span key={tick} className="absolute top-0 h-full border-l border-line-strong pl-1" style={{ left: percent(tick) }}>
            {formatTime(tick)}
          </span>
        ))}
      </div>
      <p id={help} className="sr-only">
        Drag a clip to move it, or drag its edges to trim it. With a clip focused, Left and Right arrows move it; Alt with
        an arrow trims its end, and Alt with Shift and an arrow trims its start, by a tenth of a second.
      </p>
      <div ref={track} role="list" aria-label="Video track" className="relative h-8">
        {clips.length === 0 && <div className={empty}>Connect video clips</div>}
        {/* In a fixed order, placed by the draft's: an element moved in the page loses the pointer it captured. */}
        {clips.map((clip) => {
          const index = edits.findIndex((edit) => edit.node === clip.edit.node);
          const edit = edits[index] ?? clip.edit;
          const { duration, name } = clip;
          const span = duration === undefined ? undefined : clipSpan(edit, duration);
          const label =
            span === undefined || duration === undefined
              ? `${name}, clip ${index + 1} of ${edits.length}, length not known yet`
              : `${name}, clip ${index + 1} of ${edits.length}, plays ${formatTime(span.in, true)} to ${formatTime(span.out, true)} of ${formatTime(duration, true)}`;
          return (
            <div key={edit.node} role="listitem" className="absolute inset-y-0" style={{ left: percent(starts[index] ?? 0), width: `calc(${percent(lengths[index] ?? 0)} - 2px)` }}>
              <button
                type="button"
                data-clip={edit.node}
                aria-label={label}
                aria-describedby={help}
                onPointerDown={begin('move', index)}
                onKeyDown={onKeyDown(index, edit.node)}
                className={`group relative flex size-full cursor-grab items-center gap-1.5 overflow-hidden rounded-md bg-port-video pr-2 pl-1 text-[11px] font-medium text-white outline-none focus-visible:ring-2 focus-visible:ring-focus active:cursor-grabbing ${
                  duration === undefined ? 'opacity-60' : ''
                } ${drag?.gesture === 'move' && drag.start[drag.index]?.node === edit.node ? 'ring-1 ring-white/70' : ''}`}
              >
                {clip.path && <video src={fileUrl(clip.path)} muted preload="metadata" className="pointer-events-none h-6 w-9 shrink-0 rounded-sm bg-media object-cover" />}
                <span className="truncate">{name}</span>
                {duration !== undefined && (
                  <>
                    <span onPointerDown={begin('in', index)} className="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize rounded-l-md group-hover:bg-white/50" />
                    <span onPointerDown={begin('out', index)} className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize rounded-r-md group-hover:bg-white/50" />
                  </>
                )}
              </button>
            </div>
          );
        })}
      </div>
      <div aria-label="Audio track" className="relative mt-0.5 h-8">
        {soundtrack === undefined ? (
          <div className={empty}>Connect a song from a Music node</div>
        ) : (
          <div
            className={`flex h-full items-center gap-1.5 overflow-hidden rounded-md px-2 text-[11px] font-medium ${soundtrack.song ? 'bg-port-audio text-white' : 'bg-raised text-fg-subtle'}`}
            style={{ width: percent(song) }}
          >
            <AudioLines className="size-3.5 shrink-0" strokeWidth={2} />
            <span className="truncate">{soundtrack.song ? soundtrack.name : `${soundtrack.name}: only a song can be the soundtrack for now`}</span>
          </div>
        )}
      </div>
      <MediaInputs nodeId={id} ports={mediaInputs('composition')} />
    </div>
  );
}
