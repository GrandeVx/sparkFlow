import { uploadSuffixes, type LibraryKind, type LibrarySlot } from '@spark-flow/core';
import { ImageIcon, LoaderCircle, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import type { Takes } from '../api/library';
import { fileUrl, useJob } from '../api/studio';
import { uploadFile } from '../api/upload';
import { entryBox } from './LibraryPage';
import { slotWords } from './words';

export const button =
  'h-8 rounded-lg px-3 text-[13px] font-medium focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:opacity-50';

type Props = {
  kind: LibraryKind;
  slot: LibrarySlot;
  picture: string | undefined;
  // Pictures picked or uploaded before, newest last.
  history: readonly string[];
  takes: Takes[string];
  // Why the slot cannot be generated now (its source picture is missing), or null.
  blocked: string | null;
  onGenerate(): void;
  onCancel(): void;
  onPick(path: string): void;
};

// "Rendering 3/8", "Queued", or "Sending to Studio…" while a slot's picture is made.
function useProgress(job: string | null | undefined): string {
  const view = useJob(job ?? undefined);
  if (view === undefined) return 'Sending to Studio…';
  if (view.status === 'queued') return 'Queued';
  const stage = view.progress?.stage ? `${view.progress.stage[0]?.toUpperCase()}${view.progress.stage.slice(1)}` : 'Running';
  return view.progress && view.progress.of > 0 ? `${stage} ${view.progress.at}/${view.progress.of}` : stage;
}

// One picture slot of an entry: the picture in use, made from words or from another slot, or uploaded; every take
// and earlier pick beneath it, to pick from.
export function SlotCard({ kind, slot, picture, history, takes, blocked, onGenerate, onCancel, onPick }: Props) {
  const words = slotWords[slot];
  const input = useRef<HTMLInputElement>(null);
  const [upload, setUpload] = useState<{ progress: number; error?: string } | null>(null);
  const running = takes?.running === true;
  const progress = useProgress(running ? takes.job : null);
  const choices = [...(takes?.pictures ?? []), ...history.toReversed()].filter((one, index, all) => all.indexOf(one) === index);

  const choose = async (file: File) => {
    setUpload({ progress: 0 });
    try {
      const path = await uploadFile(file, (fraction) => setUpload({ progress: fraction }));
      onPick(path);
      setUpload(null);
    } catch (error) {
      setUpload({ progress: 0, error: error instanceof Error ? error.message : 'The upload failed' });
    }
  };

  return (
    <section aria-label={words.label} className="flex min-w-0 flex-col">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h2 className="text-[15px] font-medium text-fg">{words.label}</h2>
        <span className="truncate text-xs text-fg-subtle">{words.hint}</span>
      </div>
      <div className={`relative ${entryBox(kind)}`}>
        {picture ? (
          <img src={fileUrl(picture)} alt={`${words.label} picture`} className={`size-full object-cover ${running ? 'opacity-35' : ''}`} />
        ) : (
          <span className="flex size-full flex-col items-center justify-center gap-2 text-[13px] text-fg-subtle">
            <ImageIcon className="size-5" strokeWidth={1.5} />
            No picture yet
          </span>
        )}
        {(running || (upload !== null && upload.error === undefined)) && (
          <div role="status" className="absolute inset-x-0 bottom-0 flex items-center gap-2 bg-linear-to-t from-black/75 to-transparent px-3.5 pt-8 pb-3 text-[13px] font-medium text-fg">
            <LoaderCircle className="size-3.5 animate-spin" strokeWidth={2} />
            <span className="tabular-nums">{running ? progress : `Uploading ${Math.round((upload?.progress ?? 0) * 100)}%`}</span>
          </div>
        )}
      </div>
      <div className="mt-3 flex items-center gap-1.5">
        {running ? (
          <button type="button" onClick={onCancel} className={`${button} text-fg hover:bg-hover`}>
            Cancel
          </button>
        ) : (
          <button
            type="button"
            onClick={onGenerate}
            disabled={blocked !== null}
            title={blocked ?? undefined}
            className={`${button} bg-light text-on-light hover:bg-light/90`}
          >
            {picture || choices.length > 0 ? 'Generate again' : 'Generate'}
          </button>
        )}
        <button type="button" onClick={() => input.current?.click()} className={`${button} flex items-center gap-1.5 text-fg hover:bg-hover`}>
          <Upload className="size-3.5" strokeWidth={1.75} />
          Upload
        </button>
        <input
          ref={input}
          type="file"
          accept={uploadSuffixes.image.join(',')}
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void choose(file);
          }}
        />
      </div>
      <p className="mt-1.5 text-xs text-fg-subtle">{blocked ?? words.made}</p>
      {(takes?.error ?? upload?.error) && <p className="mt-1.5 text-xs text-danger">{upload?.error ?? takes?.error}</p>}
      {choices.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label={`${words.label} pictures to pick from`}>
          {choices.map((path) => (
            <button
              key={path}
              type="button"
              aria-label={path === picture ? 'In use' : 'Use this picture'}
              aria-pressed={path === picture}
              onClick={() => onPick(path)}
              className={`size-12 overflow-hidden rounded-md border focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none ${
                path === picture ? 'border-selected ring-1 ring-selected' : 'border-line opacity-70 hover:opacity-100'
              }`}
            >
              <img src={fileUrl(path)} alt="" loading="lazy" className="size-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
