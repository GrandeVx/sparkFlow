import { librarySlots, type LibraryEntry, type LibraryKind } from '@spark-flow/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation } from 'wouter';
import { createEntry, libraryKey, useEntries } from '../api/library';
import { fileUrl } from '../api/studio';
import { NewFlowTile } from '../flows/FlowCard';
import { PageTitle } from '../shell/Shell';
import { kindWords } from './words';

// The cover box of an entry: square for a character's face, 16:9 for a place's plate.
export const entryBox = (kind: LibraryKind) =>
  `${kind === 'character' ? 'aspect-square' : 'aspect-video'} overflow-hidden rounded-node border border-line bg-node`;

// An entry's first picture (a face, a plate), or its kind's icon.
export function EntryCover({ kind, entry }: { kind: LibraryKind; entry: LibraryEntry }) {
  const pictures: Partial<Record<string, string>> = entry.pictures;
  const path = librarySlots[kind].map((slot) => pictures[slot]).find((one) => one !== undefined);
  const Icon = kindWords[kind].icon;
  return path === undefined ? (
    <span className="flex size-full items-center justify-center text-fg-subtle">
      <Icon className="size-7" strokeWidth={1.4} />
    </span>
  ) : (
    <img src={fileUrl(path)} alt="" loading="lazy" className="size-full object-cover" />
  );
}

// Characters or places: a grid of entries with their face or plate, and a tile that starts a new one.
export function LibraryPage({ kind }: { kind: LibraryKind }) {
  const words = kindWords[kind];
  const entries = useEntries(kind);
  const [, navigate] = useLocation();
  const client = useQueryClient();
  const start = useMutation({
    mutationFn: () => createEntry(kind, `New ${words.one}`),
    onSuccess: (entry) => {
      void client.invalidateQueries({ queryKey: libraryKey(kind) });
      navigate(`${words.path}/${entry.id}?new`);
    },
  });
  const columns = kind === 'character' ? 'grid-cols-4' : 'grid-cols-3';
  return (
    <>
      <PageTitle>{words.many}</PageTitle>
      {(entries.error ?? start.error) && <p className="mb-6 text-[13px] text-danger">{(entries.error ?? start.error)?.message}</p>}
      <div className={`grid ${columns} gap-x-5 gap-y-8`}>
        {entries.data?.map((entry) => (
          <Link
            key={entry.id}
            href={`${words.path}/${entry.id}`}
            className="group flex min-w-0 flex-col rounded-node focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none"
          >
            <span className={`${entryBox(kind)} transition-opacity group-hover:opacity-90`}>
              <EntryCover kind={kind} entry={entry} />
            </span>
            <span className="mt-3 truncate text-[15px] font-medium text-fg">{entry.name}</span>
            <span className="mt-0.5 line-clamp-2 text-[13px] text-fg-subtle">{entry.description || 'No description yet'}</span>
          </Link>
        ))}
        {entries.isSuccess && (
          <div className={`[&>button]:w-full ${kind === 'character' ? '[&>button]:aspect-square' : '[&>button]:aspect-video'}`}>
            <NewFlowTile onClick={() => start.mutate()} disabled={start.isPending}>
              {start.isPending ? 'Creating…' : `New ${words.one}`}
            </NewFlowTile>
          </div>
        )}
      </div>
      {entries.isPending && <p className="text-sm text-fg-subtle">Loading the {words.many.toLowerCase()}…</p>}
      {entries.data?.length === 0 && (
        <p className="mt-6 text-sm text-fg-subtle">
          {kind === 'character'
            ? 'No characters yet. A character keeps a face and an outfit the same from one shot to the next.'
            : 'No places yet. A place gives a video its setting.'}
        </p>
      )}
    </>
  );
}
