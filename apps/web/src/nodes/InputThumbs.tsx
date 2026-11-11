import { nodeOutput, type MediaAsset } from '@spark-flow/core';
import { X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { fileUrl } from '../api/studio';
import { portBg, portIcon } from '../canvas/catalog';
import { useCanvas } from '../canvas/store';
import { toFlowNode } from '../flow/convert';
import { Tooltip } from '../ui/Tooltip';

const tile = 'size-8 rounded-md border-[1.5px] border-white/80 object-cover shadow-float';

// Each connection into a node, as a small thumbnail over its media, clear of a player's controls: the picture or clip
// it brings, or its port's icon (text, sound, nothing yet). Hovering or focusing one shows a control removing it.
export function InputThumbs({ nodeId }: { nodeId: string }) {
  const edges = useCanvas(useShallow((state) => state.edges.filter((edge) => edge.target === nodeId)));
  const sources = useCanvas(useShallow((state) => edges.map((edge) => state.nodes.find((node) => node.id === edge.source))));
  const removeEdges = useCanvas((state) => state.removeEdges);
  if (edges.length === 0) return null;
  return (
    <div className="pointer-events-none absolute top-2.5 left-2.5 flex max-w-[70%] flex-wrap gap-1.5">
      {edges.map((edge, index) => {
        const source = sources[index];
        const type = edge.data?.type ?? 'text';
        const asset = source
          ? nodeOutput(toFlowNode(source)).find((one): one is MediaAsset => one.type === type && (one.type === 'image' || one.type === 'video'))
          : undefined;
        const Icon = portIcon[type];
        const name = source?.data.name ?? 'input';
        return (
          <div key={edge.id} className="group/thumb pointer-events-auto relative">
            {asset?.type === 'image' ? (
              <img src={fileUrl(asset.path)} alt="" loading="lazy" decoding="async" draggable={false} className={tile} />
            ) : asset?.type === 'video' ? (
              <video src={fileUrl(asset.path)} muted preload="metadata" className={tile} />
            ) : (
              <span className={`${tile} flex items-center justify-center text-fg/90 ${portBg[type]}`}>
                <Icon className="size-3.5" strokeWidth={2} />
              </span>
            )}
            <Tooltip label={`Disconnect ${name}`}>
              <button
                type="button"
                aria-label={`Disconnect ${name}`}
                onClick={() => removeEdges([edge.id])}
                className="nodrag absolute -top-1.5 -right-1.5 flex size-4 items-center justify-center rounded-full bg-raised text-fg opacity-0 shadow-float ring-1 ring-line-strong group-hover/thumb:opacity-100 hover:bg-hover focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none"
              >
                <X className="size-2.5" strokeWidth={2.5} />
              </button>
            </Tooltip>
          </div>
        );
      })}
    </div>
  );
}
