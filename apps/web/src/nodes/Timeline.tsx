import { clipSound, clipSpan, withAudioTrack, withClipsOf, withTimeline, type ClipEdit } from '@spark-flow/core';
import { useEffect, useEffectEvent, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { fileUrl } from '../api/studio';
import { nodeCatalog } from '../canvas/catalog';
import { useCanvas } from '../canvas/store';
import type { NodeData } from '../flow/convert';
import { AudioLane, type TimelineTrack } from './AudioLane';
import { LaneLevel } from './LaneLevel';
import { mediaInputs, TIMELINE_HEIGHT } from './layout';
import { MediaInputs } from './PortHandle';
import { dragged, formatTime, keyed, rulerTicks, shownLength, type Gesture } from './clipEdits';

export type TimelineClip = { edit: ClipEdit; name: string; path: string | undefined; duration: number | undefined };

// The drag under way: what it does to which clip, from where, at what scale (frozen, so a trimmed edge stays under
// the pointer), and the timeline as it would be if let go now.
type Drag = { gesture: Gesture; index: number; x: number; perPx: number; scale: number; start: ClipEdit[]; draft: ClipEdit[] };

// Below these widths (node pixels) a block shows no first frame, and no trim handles.
const thumbWidth = 72;
const handlesWidth = 28;

const empty = 'flex h-full items-center rounded-md border border-dashed border-line-strong px-2 text-[11px] text-fg-subtle';

// A Composition node's timeline, as in the reference: a ruler, the video track with a block per clip sized by its
// trimmed length, then an audio track per connected sound, placed where it starts. Dragging a block moves it,
// dragging its edges trims it; the arrow keys do the same. Each track's level and mute beside it, the clips' own
// sound's beside the video track. Its inputs sit beside the video track and the first audio track: TIMELINE_HEIGHT
// (layout.ts) with one audio track, taller with more.
export function Timeline({ id, params, clips, tracks }: { id: string; params: NodeData['params']; clips: TimelineClip[]; tracks: TimelineTrack[] }) {
  const updateNode = useCanvas((state) => state.updateNode);
  const help = useId();
  const track = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const byNode = new Map(clips.map((clip) => [clip.edit.node, clip]));
  const durationOf = (edit: ClipEdit) => byNode.get(edit.node)?.duration;
  const edits = drag?.draft ?? clips.map((clip) => clip.edit);
  const lengths = edits.map((edit) => shownLength(edit, durationOf(edit)));
  const total = lengths.reduce((sum, one) => sum + one, 0);
  // The video's length; without clips, as long as the tracks.
  const tracksEnd = Math.max(0, ...tracks.map((track) => track.edit.start + shownLength(track.edit, track.duration)));
  const scale = Math.max(drag?.scale ?? (total > 0 ? total : tracksEnd), 1);
  const percent = (seconds: number) => `${(seconds / scale) * 100}%`;
  // A block's width in the node's own pixels (the track spans the card less its border and padding, and the levels).
  const pixels = (seconds: number) => (seconds / scale) * (nodeCatalog.composition.width - 26 - 82);
  const alt = navigator.userAgent.includes('Mac') ? 'Option' : 'Alt';

  // An edit also forgets the order and trims of clips whose node was deleted from the flow.
  const commit = (next: ClipEdit[]) => {
    if (JSON.stringify(next) === JSON.stringify(clips.map((clip) => clip.edit))) return;
    const exist = new Set(useCanvas.getState().nodes.map((node) => node.id));
    updateNode(id, { params: withClipsOf(withTimeline(params, next), exist) });
  };

  const begin = (gesture: Gesture, index: number) => (event: PointerEvent<HTMLElement>) => {
    // Neither the node moves nor the canvas pans.
    event.stopPropagation();
    const width = track.current?.getBoundingClientRect().width ?? 0;
    if (event.button !== 0 || width === 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ gesture, index, x: event.clientX, perPx: scale / width, scale, start: edits, draft: edits });
  };
  // Followed on the window: the pointer may leave the node, and a block that narrows drops its trim handles, and
  // with them the pointer they captured.
  const onMove = useEffectEvent((event: globalThis.PointerEvent) => {
    if (drag !== null) setDrag({ ...drag, draft: dragged(drag.start, drag.index, drag.gesture, (event.clientX - drag.x) * drag.perPx, durationOf) });
  });
  const onEnd = useEffectEvent(() => {
    if (drag === null) return;
    commit(drag.draft);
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

  const onKeyDown = (index: number, node: string) => (event: KeyboardEvent<HTMLElement>) => {
    const next = keyed(edits, index, event, durationOf);
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    commit(next);
    // A moved block is a moved element, which loses the focus.
    requestAnimationFrame(() => track.current?.querySelector<HTMLElement>(`[data-clip="${CSS.escape(node)}"]`)?.focus());
  };

  const starts = lengths.map((_, i) => lengths.slice(0, i).reduce((sum, one) => sum + one, 0));
  const sound = clipSound(params);

  return (
    <div className="nodrag nopan relative border-t border-line px-3 pt-2 pb-2.5">
      <div aria-hidden className="mb-1 flex h-4 gap-1.5">
        <div className="relative min-w-0 flex-1 overflow-hidden text-[10px] leading-4 text-fg-subtle tabular-nums">
          {/* A mark too near the end would have its time cut off. */}
          {rulerTicks(scale).filter((tick) => tick / scale <= 0.92).map((tick) => (
            <span key={tick} className="absolute top-0 h-full border-l border-line-strong pl-1" style={{ left: percent(tick) }}>
              {formatTime(tick)}
            </span>
          ))}
        </div>
        <div className="w-[76px] shrink-0" />
      </div>
      <p id={help} className="sr-only">
        Drag a clip to move it, or drag its edges to trim it. With a clip focused, Left and Right arrows move it; {alt}{' '}
        with an arrow trims its end, and {alt} with Shift and an arrow trims its start, by a tenth of a second. Audio
        tracks move along the timeline the same way.
      </p>
      <div className="flex h-8 items-center gap-1.5">
        <div ref={track} role="list" aria-label="Video track" className="relative h-full min-w-0 flex-1">
          {clips.length === 0 && <div className={empty}>Connect video clips</div>}
          {/* In a fixed order, placed by the draft's: an element moved in the page loses the pointer it captured. */}
          {clips.map((clip) => {
            const index = edits.findIndex((edit) => edit.node === clip.edit.node);
            const edit = edits[index] ?? clip.edit;
            const { duration, name } = clip;
            // A narrow block is all grip, so it can still be moved (trimmed from the keyboard); a still only where it fits.
            const width = pixels(lengths[index] ?? 0);
            const held = drag !== null && drag.start[drag.index]?.node === edit.node;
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
                  } ${held && drag.gesture === 'move' ? 'ring-1 ring-white/70' : ''}`}
                >
                  {clip.path && width >= thumbWidth && <video src={fileUrl(clip.path)} muted preload="metadata" className="pointer-events-none h-6 w-9 shrink-0 rounded-sm bg-media object-cover" />}
                  <span className="truncate">{name}</span>
                  {duration !== undefined && (width >= handlesWidth || held) && (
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
        <LaneLevel name="Clip sound" level={sound} onChange={(level) => updateNode(id, { params: { ...params, clip_db: level.db, clip_mute: level.mute } })} />
      </div>
      <div role="list" aria-label="Audio tracks">
        {tracks.length === 0 ? (
          <div className="mt-0.5 flex h-8 gap-1.5">
            <div className={`${empty} min-w-0 flex-1`}>Connect audio: a song, speech or any sound</div>
            <div className="w-[76px] shrink-0" />
          </div>
        ) : (
          tracks.map((one) => (
            <AudioLane key={one.edit.node} track={one} scale={scale} end={total > 0 ? total : Infinity} describedBy={help} onChange={(edit) => updateNode(id, { params: withAudioTrack(params, edit) })} />
          ))
        )}
      </div>
      <MediaInputs nodeId={id} ports={mediaInputs('composition')} height={TIMELINE_HEIGHT} />
    </div>
  );
}
