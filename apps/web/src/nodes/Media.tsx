import type { MediaAsset } from '@spark-flow/core';
import type { LucideIcon } from 'lucide-react';

const src = (asset: MediaAsset) => `/files/${asset.path.split('/').map(encodeURIComponent).join('/')}`;

export function Media({ asset }: { asset: MediaAsset }) {
  switch (asset.type) {
    case 'image':
      return <img src={src(asset)} alt="" draggable={false} className="block max-h-[480px] w-full bg-media object-contain" />;
    case 'video':
      return <video src={src(asset)} controls muted loop playsInline className="nodrag block max-h-[480px] w-full bg-media" />;
    case 'audio':
      return (
        <div className="bg-media px-3 py-3">
          <audio src={src(asset)} controls className="nodrag h-9 w-full" />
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
