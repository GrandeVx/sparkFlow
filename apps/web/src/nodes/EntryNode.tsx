import { librarySlots, snapshotOf, type EntrySnapshot, type LibraryEntry, type LibraryKind } from '@spark-flow/core';
import type { NodeProps } from '@xyflow/react';
import { AudioLines } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'wouter';
import { useEntries } from '../api/library';
import { fileUrl } from '../api/studio';
import { useCanvas } from '../canvas/store';
import { VOICE_HANDLE, type CanvasNode } from '../flow/convert';
import { EntryCover } from '../library/LibraryPage';
import { kindWords, slotWords, standInNote } from '../library/words';
import { mediaClip, NodeFrame } from './NodeFrame';
import { ParamsBar } from './ParamsBar';
import { OutputPort } from './PortHandle';

const action = 'h-8 rounded-lg px-2.5 text-[13px] font-medium hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none';

// What a run reads of an entry: a later save that changes none of it (a pick kept in history) is no change.
const same = (a: EntrySnapshot, b: EntrySnapshot) =>
  JSON.stringify([a.name, a.description, a.pictures, a.voice]) === JSON.stringify([b.name, b.description, b.pictures, b.voice]);

// A character or place from the library: its pictures (and a character's voice) are the node's output. The node
// keeps its own copy of the entry, so the flow runs as it was when the entry changes or is deleted, and says so.
export function EntryNode({ id, type, data, selected }: NodeProps<CanvasNode>) {
  const kind: LibraryKind = type === 'place' ? 'place' : 'character';
  const words = kindWords[kind];
  const entries = useEntries(kind);
  const updateNode = useCanvas((state) => state.updateNode);
  const kept = data.entry;
  // Choosing another entry: the copy kept stays until one is picked, so closing the list changes nothing.
  const [picking, setPicking] = useState(false);
  // An edge into an audio port leaves from the voice handle (see outputHandle), which shows while there is one.
  const voiced = useCanvas((state) => kind === 'character' && state.edges.some((edge) => edge.source === id && edge.sourceHandle === VOICE_HANDLE));
  const live = kept && entries.data?.find((entry) => entry.id === kept.id);
  const fresh = live && snapshotOf(kind, live);
  const choose = (entry: LibraryEntry) => {
    updateNode(id, { entry: snapshotOf(kind, entry), name: entry.name });
    setPicking(false);
  };
  const listing = kept === undefined || picking;
  const note = kept && standInNote(kind, kept.pictures);

  const bar = (
    <ParamsBar id={id} params={data.params} specs={{}}>
      {kept && (
        <>
          <button type="button" onClick={() => setPicking(!picking)} aria-pressed={picking} className={action}>
            Change
          </button>
          {live && (
            <Link href={`${words.path}/${kept.id}`} className={`${action} flex items-center`}>
              Open in library
            </Link>
          )}
        </>
      )}
    </ParamsBar>
  );

  return (
    <NodeFrame id={id} type={type} name={data.name} selected={selected} bar={bar}>
      <div className="relative">
        <div className={mediaClip(kept === undefined)}>
          {listing ? (
            <div className="nodrag nowheel flex max-h-72 flex-col gap-0.5 overflow-y-auto bg-media p-1.5">
              <span className="flex items-center justify-between px-2 pt-1 pb-1.5 text-xs text-fg-subtle">
                Choose a {words.one}
                {kept && (
                  <button type="button" onClick={() => setPicking(false)} className="font-medium text-fg hover:underline">
                    Keep {kept.name}
                  </button>
                )}
              </span>
              {entries.data?.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => choose(entry)}
                  className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[13px] font-medium text-fg hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none"
                >
                  <span className="size-8 shrink-0 overflow-hidden rounded-md bg-raised">
                    <EntryCover kind={kind} entry={entry} />
                  </span>
                  <span className="truncate">{entry.name}</span>
                </button>
              ))}
              {entries.data?.length === 0 && (
                <p className="px-2 pb-2 text-[13px] text-fg-muted">
                  No {words.many.toLowerCase()} yet.{' '}
                  <Link href={words.path} className="text-fg underline underline-offset-2">
                    Open {words.many}
                  </Link>
                </p>
              )}
              {entries.error && <p className="px-2 pb-2 text-[13px] text-danger">{entries.error.message}</p>}
            </div>
          ) : kind === 'character' ? (
            <div className="grid grid-cols-3 gap-px bg-line">
              {librarySlots.character.map((slot) => {
                const path = kept?.pictures[slot];
                return path ? (
                  <img key={slot} src={fileUrl(path)} alt={slotWords[slot].label} title={slotWords[slot].label} loading="lazy" draggable={false} className="aspect-square w-full bg-media object-cover" />
                ) : (
                  <span key={slot} title={`No ${slotWords[slot].label.toLowerCase()} picture`} className="aspect-square bg-media" />
                );
              })}
            </div>
          ) : kept?.pictures.plate ? (
            <img src={fileUrl(kept.pictures.plate)} alt="" loading="lazy" draggable={false} className="block aspect-video w-full bg-media object-cover" />
          ) : (
            <span className="block aspect-video bg-media" />
          )}
        </div>
        <OutputPort nodeId={id} type="image" />
        {(kept?.voice !== undefined || voiced) && <OutputPort nodeId={id} type="audio" handle={VOICE_HANDLE} />}
      </div>
      {kept && (
        <div className="flex flex-col gap-1 px-4 py-3">
          <span className="flex items-center gap-2 text-[13px] font-medium text-fg">
            <span className="truncate">{kept.name}</span>
            {kept.voice && (
              <span className="flex shrink-0 items-center gap-1 text-xs font-normal text-fg-subtle">
                <AudioLines className="size-3.5" strokeWidth={1.75} />
                Voice
              </span>
            )}
          </span>
          <p className="line-clamp-2 text-xs text-fg-muted">{kept.description || 'No description'}</p>
          {note && <p className="text-xs text-warning">{note}.</p>}
          {entries.isSuccess && live === undefined && (
            <p className="text-xs text-fg-subtle">Deleted from the library: this node runs from the copy it keeps.</p>
          )}
          {fresh && !same(fresh, kept) && (
            <p className="flex items-center justify-between gap-2 text-xs text-fg-subtle">
              Changed in the library since.
              <button type="button" onClick={() => updateNode(id, { entry: fresh, name: fresh.name })} className="nodrag shrink-0 font-medium text-fg hover:underline">
                Update from library
              </button>
            </p>
          )}
        </div>
      )}
    </NodeFrame>
  );
}
