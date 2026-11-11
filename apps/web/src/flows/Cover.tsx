import type { MediaAsset } from '@spark-flow/core';
import { Workflow } from 'lucide-react';
import { fileUrl } from '../api/studio';

// A flow's cover: its newest picture, or the first frame of its newest clip; a quiet placeholder without either.
export function Cover({ asset }: { asset: MediaAsset | null }) {
  const fill = 'size-full object-cover';
  if (asset?.type === 'image') return <img src={fileUrl(asset.path)} alt="" loading="lazy" className={fill} />;
  if (asset?.type === 'video') return <video src={`${fileUrl(asset.path)}#t=0.1`} muted playsInline preload="metadata" className={fill} />;
  return (
    <span className="flex size-full items-center justify-center text-fg-subtle">
      <Workflow className="size-7" strokeWidth={1.4} />
    </span>
  );
}
