import type { MediaAsset } from '@spark-flow/core';
import { CircleAlert, CircleSlash, type LucideIcon } from 'lucide-react';
import { fileUrl } from '../api/studio';

export function Media({ asset }: { asset: MediaAsset }) {
  const src = fileUrl(asset.path);
  switch (asset.type) {
    case 'image':
      return <img src={src} alt="" loading="lazy" decoding="async" draggable={false} className="block max-h-[560px] w-full bg-media object-contain" />;
    case 'video':
      return <video src={src} controls loop playsInline preload="metadata" className="nodrag block max-h-[560px] w-full bg-media" />;
    case 'audio':
      return (
        <div className="bg-media px-3 py-3">
          <audio src={src} controls className="nodrag h-9 w-full" />
        </div>
      );
  }
}

export function MediaEmpty({ icon: Icon, text }: { icon: LucideIcon; text: string }) {
  return (
    <div className="flex aspect-video flex-col items-center justify-center gap-2 bg-media text-[13px] text-fg-subtle">
      <Icon className="size-5" strokeWidth={1.5} />
      {text}
    </div>
  );
}

// A run that left no media: what went wrong, in Studio's words.
export function RunFailed({ cancelled, error }: { cancelled: boolean; error: string | undefined }) {
  const Icon = cancelled ? CircleSlash : CircleAlert;
  return (
    <div className="flex aspect-video flex-col items-center justify-center gap-2 bg-media px-8 text-center text-[13px]">
      <Icon className={`size-5 ${cancelled ? 'text-fg-subtle' : 'text-danger'}`} strokeWidth={1.5} />
      <span className="font-medium text-fg">{cancelled ? 'This run was cancelled' : 'This run failed'}</span>
      {error && <span className="nowheel max-h-24 overflow-y-auto text-fg-muted select-text">{error}</span>}
    </div>
  );
}
