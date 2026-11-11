import { librarySlots, type LibraryEntry, type LibraryKind, type LibrarySlot } from '@spark-flow/core';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronLeft } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import { deleteEntry, libraryKey, useEntry, useTakeAction, useTakes } from '../api/library';
import { Confirm } from '../ui/Confirm';
import { button, SlotCard } from './SlotCard';
import { useSaveEntry, withPicture } from './useSaveEntry';
import { VoiceField } from './VoiceField';
import { kindWords, slotWords, standInNote } from './words';

// The slot a slot's picture is made from: the front from the face, the back from the front.
const source: Partial<Record<LibrarySlot, LibrarySlot>> = { front: 'face', back: 'front' };
// Candidates a picture made from words gives at once; an edit gives one.
const candidates = (slot: LibrarySlot) => (source[slot] === undefined ? 2 : 1);

// A text field saved when it loses focus (or on Enter, for a single line).
function Field({ value, label, multiline = false, autoFocus = false, onSave }: { value: string; label: string; multiline?: boolean; autoFocus?: boolean; onSave(value: string): void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft !== value) onSave(draft);
    setDraft(null);
  };
  const common = {
    'aria-label': label,
    value: draft ?? value,
    autoFocus,
    onFocus: (event: { currentTarget: HTMLInputElement | HTMLTextAreaElement }) => autoFocus && event.currentTarget.select(),
    onBlur: commit,
  };
  return multiline ? (
    <textarea
      {...common}
      rows={2}
      placeholder={label}
      onChange={(event) => setDraft(event.target.value)}
      className="mt-3 w-full resize-none rounded-xl border border-line bg-node px-3.5 py-2.5 text-[15px] text-fg outline-none placeholder:text-fg-subtle focus-visible:ring-2 focus-visible:ring-focus"
    />
  ) : (
    <input
      {...common}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
      className="-ml-2 min-w-0 flex-1 rounded-md bg-transparent px-2 text-[30px] font-normal tracking-[-0.015em] text-fg outline-none hover:bg-hover/50 focus-visible:bg-hover/50 focus-visible:ring-2 focus-visible:ring-focus"
    />
  );
}

// Where a new character stands: the face first, then the front and the back, each made from the one before. A guide
// only: any slot can be generated or uploaded in any order its source allows.
function Steps({ kind, entry }: { kind: LibraryKind; entry: LibraryEntry }) {
  const pictures: Partial<Record<string, string>> = entry.pictures;
  const slots = librarySlots[kind];
  const next = slots.find((slot) => pictures[slot] === undefined);
  if (kind !== 'character' || next === undefined) return null;
  return (
    <ol aria-label="Steps" className="mt-6 flex items-center gap-2 text-[13px]">
      {slots.map((slot, index) => (
        <li key={slot} className={`flex items-center gap-2 ${slot === next ? 'text-fg' : pictures[slot] ? 'text-fg-muted' : 'text-fg-subtle'}`}>
          {index > 0 && <span className="text-fg-subtle">→</span>}
          <span className={`flex size-5 items-center justify-center rounded-full text-[11px] ${slot === next ? 'bg-light text-on-light' : 'bg-raised'}`}>{index + 1}</span>
          {slotWords[slot].label}
          {slot === next && <span className="text-fg-subtle">· next</span>}
        </li>
      ))}
    </ol>
  );
}

// A character's or place's page: its name and description, a slot per picture, a character's voice, and delete.
export function EntryPage({ kind, id }: { kind: LibraryKind; id: string }) {
  const words = kindWords[kind];
  const fresh = new URLSearchParams(useSearch()).has('new');
  const entry = useEntry(kind, id);
  const takes = useTakes(kind, id);
  const action = useTakeAction(kind, id);
  const save = useSaveEntry(kind, id);
  const client = useQueryClient();
  const [, navigate] = useLocation();
  const [deleting, setDeleting] = useState<'asking' | 'busy' | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  if (entry.isPending) return <p className="text-sm text-fg-subtle">Loading…</p>;
  if (!entry.data) {
    return (
      <>
        <p className="text-sm text-fg-muted">{entry.error?.message ?? `There is no such ${words.one}.`}</p>
        <Link href={words.path} className="mt-4 inline-block text-[13px] font-medium text-fg hover:underline">
          All {words.many.toLowerCase()}
        </Link>
      </>
    );
  }
  const current = entry.data;
  const pictures: Partial<Record<string, string>> = current.pictures;
  const history: Partial<Record<string, string[]>> = current.history;

  const remove = async () => {
    setDeleting('busy');
    try {
      await deleteEntry(kind, id);
      void client.invalidateQueries({ queryKey: libraryKey(kind) });
      navigate(words.path);
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : 'Deleting failed');
      setDeleting(null);
    }
  };

  return (
    <>
      <Link href={words.path} className="-ml-1 mb-4 inline-flex items-center gap-1 text-[13px] font-medium text-fg-muted hover:text-fg">
        <ChevronLeft className="size-4" strokeWidth={1.75} />
        {words.many}
      </Link>
      <div className="flex items-center gap-6">
        <Field value={current.name} label="Name" autoFocus={fresh} onSave={(name) => name.trim() && save.mutate((one) => ({ ...one, name: name.trim() }))} />
        <button type="button" onClick={() => setDeleting('asking')} className={`${button} text-fg-muted hover:bg-hover hover:text-fg`}>
          Delete
        </button>
      </div>
      <Field value={current.description} label={words.describe} multiline onSave={(description) => save.mutate((one) => ({ ...one, description }))} />
      {(save.error ?? action.error ?? takes.error) && (
        <p className="mt-3 text-[13px] text-danger">{(save.error ?? action.error ?? takes.error)?.message}</p>
      )}
      <Steps kind={kind} entry={current} />
      {standInNote(kind, current.pictures) && <p className="mt-4 text-[13px] text-warning">{standInNote(kind, current.pictures)}.</p>}
      <div className={`mt-8 grid gap-5 ${kind === 'character' ? 'grid-cols-3' : 'grid-cols-2'}`}>
        {librarySlots[kind].map((slot) => {
          const from = source[slot];
          return (
            <SlotCard
              key={slot}
              kind={kind}
              slot={slot}
              picture={pictures[slot]}
              history={history[slot] ?? []}
              takes={takes.data?.[slot]}
              blocked={from !== undefined && pictures[from] === undefined ? `Pick a ${slotWords[from].label.toLowerCase()} picture first` : null}
              onGenerate={() => action.mutate({ slot, count: candidates(slot) })}
              onCancel={() => action.mutate({ slot, cancel: true })}
              onPick={(path) => save.mutate((one) => withPicture(one, slot, path))}
            />
          );
        })}
      </div>
      {'voice' in current && (
        <VoiceField voice={current.voice} onChange={(voice) => save.mutate((one) => ({ ...one, voice }))} />
      )}
      {deleting && (
        <Confirm
          title={`Delete ${current.name}?`}
          detail={`The ${words.one} leaves the library, and a picture being made for it is cancelled. Flows that use it keep running from their own copy; the pictures stay in Studio. It cannot be undone.`}
          action={deleting === 'busy' ? 'Deleting…' : 'Delete'}
          danger
          busy={deleting === 'busy'}
          onConfirm={() => void remove()}
          onCancel={() => setDeleting(null)}
        />
      )}
      {deleteError && <p className="mt-3 text-[13px] text-danger">{deleteError}</p>}
    </>
  );
}
