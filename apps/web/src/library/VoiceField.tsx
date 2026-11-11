import { uploadSuffixes, type Character } from '@spark-flow/core';
import { AudioLines, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { fileUrl } from '../api/studio';
import { uploadFile } from '../api/upload';
import { oneAtATime } from '../nodes/Media';
import { button } from './SlotCard';

type Voice = Character['voice'];

// A character's voice: a clip of them speaking, which a Text to Speech node can clone through the Character node.
// The consent is given for that clip (as a Text to Speech node keeps it): another clip needs it again, and a node
// gives the voice only with it.
export function VoiceField({ voice, onChange }: { voice: Voice; onChange(voice: Voice): void }) {
  const input = useRef<HTMLInputElement>(null);
  const [upload, setUpload] = useState<{ progress: number; error?: string } | null>(null);
  const choose = async (file: File) => {
    setUpload({ progress: 0 });
    try {
      const path = await uploadFile(file, (fraction) => setUpload({ progress: fraction }));
      onChange({ path });
      setUpload(null);
    } catch (error) {
      setUpload({ progress: 0, error: error instanceof Error ? error.message : 'The upload failed' });
    }
  };
  return (
    <section aria-label="Voice" className="mt-12">
      <h2 className="text-[15px] font-medium text-fg">Voice</h2>
      <p className="mt-1 text-[13px] text-fg-muted">A clip of one speaker, to clone in Text to Speech through the Character node. Optional.</p>
      <div className="mt-4 flex flex-col gap-3 rounded-node border border-line bg-node p-4">
        {voice ? (
          <>
            <audio src={fileUrl(voice.path)} controls preload="metadata" {...oneAtATime} className="h-9 w-full" />
            <label className="flex items-start gap-2 text-[13px] text-fg">
              <input
                type="checkbox"
                checked={voice.consent === voice.path}
                onChange={(event) => onChange(event.target.checked ? { ...voice, consent: voice.path } : { path: voice.path })}
                className="mt-0.5 size-3.5 shrink-0 accent-fg"
              />
              I have the speaker's consent to clone this voice
            </label>
          </>
        ) : (
          <p className="flex items-center gap-2 text-[13px] text-fg-subtle">
            <AudioLines className="size-4" strokeWidth={1.75} />
            {upload && upload.error === undefined ? `Uploading ${Math.round(upload.progress * 100)}%` : 'No voice yet'}
          </p>
        )}
        <div className="flex gap-1.5">
          <button type="button" onClick={() => input.current?.click()} className={`${button} flex items-center gap-1.5 text-fg hover:bg-hover`}>
            <Upload className="size-3.5" strokeWidth={1.75} />
            {voice ? 'Replace' : 'Upload a clip'}
          </button>
          {voice && (
            <button type="button" onClick={() => onChange(undefined)} className={`${button} text-fg hover:bg-hover`}>
              Remove
            </button>
          )}
        </div>
        <input
          ref={input}
          type="file"
          accept={uploadSuffixes.audio.join(',')}
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void choose(file);
          }}
        />
        {upload?.error && <p className="text-xs text-danger">{upload.error}</p>}
      </div>
    </section>
  );
}
