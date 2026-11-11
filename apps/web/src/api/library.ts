import { characterSchema, placeSchema, type LibraryEntry, type LibraryKind, type LibrarySlot } from '@spark-flow/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';

const bases: Record<LibraryKind, string> = { character: '/app-api/characters', place: '/app-api/places' };
const schemas = { character: characterSchema, place: placeSchema } as const;
const errorSchema = z.looseObject({ error: z.string() });

// A slot's pictures made so far, newest first, and its run (see the server's library/workshop.ts).
const takesSchema = z.partialRecord(
  z.string(),
  z.object({ running: z.boolean(), job: z.string().nullable(), error: z.string().nullable(), pictures: z.array(z.string()) }),
);
export type Takes = z.infer<typeof takesSchema>;

const refusal = async (res: Response) =>
  errorSchema.safeParse(await res.json().catch(() => null)).data?.error ?? `The server answered ${res.status}`;
async function json(res: Response): Promise<unknown> {
  if (!res.ok) throw new Error(await refusal(res));
  return res.json();
}
const send = (url: string, method: string, body: unknown) =>
  fetch(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const entryUrl = (kind: LibraryKind, id: string) => `${bases[kind]}/${encodeURIComponent(id)}`;

export const libraryKey = (kind: LibraryKind) => ['library', kind];

// Every entry of `kind`, most recently changed first.
export const useEntries = (kind: LibraryKind) =>
  useQuery({
    queryKey: libraryKey(kind),
    queryFn: async (): Promise<LibraryEntry[]> => z.array(schemas[kind]).parse(await json(await fetch(bases[kind]))),
  });

// One entry; null when there is none with that id.
export const useEntry = (kind: LibraryKind, id: string) =>
  useQuery({
    queryKey: [...libraryKey(kind), id],
    queryFn: async (): Promise<LibraryEntry | null> => {
      const res = await fetch(entryUrl(kind, id));
      return res.status === 404 ? null : schemas[kind].parse(await json(res));
    },
  });

export const createEntry = async (kind: LibraryKind, name: string): Promise<LibraryEntry> =>
  schemas[kind].parse(await json(await send(bases[kind], 'POST', { name })));

// Saves `entry`; another copy saved first, its copy comes back and wins.
export async function saveEntry(kind: LibraryKind, entry: LibraryEntry): Promise<{ saved: boolean; entry: LibraryEntry }> {
  const res = await send(entryUrl(kind, entry.id), 'PUT', entry);
  if (res.status === 409) return { saved: false, entry: z.object({ entry: schemas[kind] }).parse(await res.json()).entry };
  return { saved: true, entry: schemas[kind].parse(await json(res)) };
}

export async function deleteEntry(kind: LibraryKind, id: string): Promise<void> {
  const res = await fetch(entryUrl(kind, id), { method: 'DELETE' });
  if (!res.ok && res.status !== 404) throw new Error(await refusal(res));
}

// The entry's pictures in the making, read again every few seconds while one is made.
export const useTakes = (kind: LibraryKind, id: string) =>
  useQuery({
    queryKey: [...libraryKey(kind), id, 'takes'],
    queryFn: async (): Promise<Takes> => takesSchema.parse(await json(await fetch(`${entryUrl(kind, id)}/takes`))),
    refetchInterval: (query) => (Object.values(query.state.data ?? {}).some((slot) => slot?.running) ? 2000 : false),
  });

// Makes `count` pictures for a slot, or cancels the one being made; the takes are read again after.
export function useTakeAction(kind: LibraryKind, id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ slot, count, cancel = false }: { slot: LibrarySlot; count?: number; cancel?: boolean }) => {
      const url = `${entryUrl(kind, id)}/takes/${slot}${cancel ? '/cancel' : ''}`;
      const res = await send(url, 'POST', cancel ? {} : { count: count ?? 1 });
      if (!res.ok) throw new Error(await refusal(res));
    },
    onSettled: () => client.invalidateQueries({ queryKey: [...libraryKey(kind), id, 'takes'] }),
  });
}
