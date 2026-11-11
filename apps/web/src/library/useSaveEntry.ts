import { limiter, type LibraryEntry, type LibraryKind, type LibrarySlot } from '@spark-flow/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { libraryKey, saveEntry } from '../api/library';

// One save at a time, each from the copy the last one left, so two quick edits do not refuse each other's rev.
const queue = limiter(1);

// Saves a change of the entry as it is now. When another copy saved first, that copy is shown and the change is
// refused with a message.
export function useSaveEntry(kind: LibraryKind, id: string) {
  const client = useQueryClient();
  const key = [...libraryKey(kind), id];
  return useMutation({
    mutationFn: (change: (entry: LibraryEntry) => LibraryEntry) =>
      queue(async () => {
        const current = client.getQueryData<LibraryEntry | null>(key);
        if (!current) throw new Error(`This ${kind} is not loaded`);
        const result = await saveEntry(kind, change(current));
        client.setQueryData(key, result.entry);
        if (!result.saved) throw new Error(`This ${kind} changed elsewhere: the latest copy is shown, try again`);
        return result.entry;
      }),
    onSettled: () => client.invalidateQueries({ queryKey: libraryKey(kind), exact: true }),
  });
}

// The entry with `path` as the slot's picture; the one it replaces, and the new one, kept in the slot's history.
export function withPicture(entry: LibraryEntry, slot: LibrarySlot, path: string): LibraryEntry {
  const pictures: Partial<Record<string, string>> = entry.pictures;
  const history: Partial<Record<string, string[]>> = entry.history;
  const before = pictures[slot];
  const kept = [...(history[slot] ?? []), ...(before === undefined ? [] : [before]), path];
  const unique = kept.filter((one, index) => kept.lastIndexOf(one) === index);
  return { ...entry, pictures: { ...pictures, [slot]: path }, history: { ...history, [slot]: unique } } as LibraryEntry;
}

// The pictures a slot offers to pick from: its takes (newest first), then earlier picks and uploads (newest first),
// each once, at most `most`, and always the one in use. Only the list is cut: no file is ever deleted, as flows may
// still point to any of them.
export function recentChoices(takes: readonly string[], history: readonly string[], picture: string | undefined, most = 12): string[] {
  const all = [...takes, ...history.toReversed()].filter((one, index, list) => list.indexOf(one) === index);
  const recent = all.slice(0, most);
  return picture === undefined || recent.includes(picture) || !all.includes(picture) ? recent : [...recent.slice(0, most - 1), picture];
}
