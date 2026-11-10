import { nodeOutput, type MediaAsset } from '@spark-flow/core';
import { useShallow } from 'zustand/react/shallow';
import { fileUrl } from '../api/studio';
import { useCanvas } from '../canvas/store';
import { toFlowNode } from '../flow/convert';

// The pictures and clips connected to a node, as small thumbnails over its media, clear of a player's controls.
export function InputThumbs({ nodeId }: { nodeId: string }) {
  const sources = useCanvas(
    useShallow((state) =>
      state.edges.filter((edge) => edge.target === nodeId).map((edge) => state.nodes.find((node) => node.id === edge.source)),
    ),
  );
  const assets = sources.flatMap((source) =>
    source ? nodeOutput(toFlowNode(source)).filter((asset): asset is MediaAsset => asset.type === 'image' || asset.type === 'video') : [],
  );
  if (assets.length === 0) return null;
  return (
    <div className="pointer-events-none absolute top-2.5 left-2.5 flex max-w-[70%] flex-wrap gap-1.5">
      {assets.map((asset, index) => {
        const className = 'size-8 rounded-md border-[1.5px] border-white/80 object-cover shadow-float';
        return asset.type === 'image' ? (
          <img key={`${asset.path}-${index}`} src={fileUrl(asset.path)} alt="" loading="lazy" decoding="async" draggable={false} className={className} />
        ) : (
          <video key={`${asset.path}-${index}`} src={fileUrl(asset.path)} muted preload="metadata" className={className} />
        );
      })}
    </div>
  );
}
