import { X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { fileUrl } from '../api/studio';
import { portBg, portIcon } from '../canvas/catalog';
import { useCanvas } from '../canvas/store';
import { Tooltip } from '../ui/Tooltip';
import { connectedInputs } from './connected';
import { Picture } from './Picture';
import { useThumb } from './thumbs';

const tile = 'size-8 rounded-md border-[1.5px] border-white/80 object-cover shadow-float';

// Each connection into a node, as a small thumbnail over its media, clear of a player's controls: the picture or clip
// it brings, or its port's icon (text, sound, nothing yet). Hovering or focusing one (or, without hover, always)
// shows a control removing it.
export function InputThumbs({ nodeId }: { nodeId: string }) {
  const edges = useCanvas(useShallow((state) => state.edges.filter((edge) => edge.target === nodeId)));
  const nodes = useCanvas(useShallow((state) => state.nodes.filter((node) => node.id === nodeId || edges.some((edge) => edge.source === node.id))));
  const removeEdges = useCanvas((state) => state.removeEdges);
  const inputs = connectedInputs(nodeId, edges, nodes);
  if (inputs.length === 0) return null;
  return (
    <div className="pointer-events-none absolute top-2.5 left-2.5 flex max-w-[70%] flex-wrap gap-1.5">
      {inputs.map(({ edge, type, asset, label }) => {
        const Icon = portIcon[type];
        return (
          <div key={edge} className="group/thumb pointer-events-auto relative">
            {asset?.type === 'image' ? (
              <Picture path={asset.path} width={96} className={tile} />
            ) : asset?.type === 'video' ? (
              <ClipTile path={asset.path} />
            ) : (
              <span className={`${tile} flex items-center justify-center text-fg/90 ${portBg[type]}`}>
                <Icon className="size-3.5" strokeWidth={2} />
              </span>
            )}
            <Tooltip label={label}>
              <button
                type="button"
                aria-label={label}
                onClick={() => removeEdges([edge])}
                className="nodrag absolute -top-1.5 -right-1.5 flex size-4 items-center justify-center rounded-full bg-raised text-fg opacity-0 shadow-float ring-1 ring-line-strong group-hover/thumb:opacity-100 hover:bg-hover focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none [@media(hover:none)]:opacity-100"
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

// A clip's first frame, as the server's thumb; without one, the clip's start, read for it.
function ClipTile({ path }: { path: string }) {
  const poster = useThumb(path, 96);
  return <video src={fileUrl(path)} poster={poster ?? undefined} muted preload={poster === null ? 'metadata' : 'none'} className={tile} />;
}
