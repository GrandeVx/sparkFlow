import type { PortType } from '@spark-flow/core';
import { Handle, Position, useConnection } from '@xyflow/react';
import { Upload } from 'lucide-react';
import { useMemo } from 'react';
import { useCapabilities } from '../api/studio';
import { portBg, portIcon } from '../canvas/catalog';
import { checkConnection } from '../canvas/connect';
import { Tooltip } from '../ui/Tooltip';

type Props = { nodeId: string; id: string; side: 'source' | 'target'; type: PortType | null; label: string; top: number };

// While an edge is being dragged, whether this handle would refuse it.
function useRefused(nodeId: string, id: string, side: Props['side']): boolean {
  const caps = useCapabilities();
  const from = useConnection((c) => (c.inProgress ? `${c.fromNode.id} ${c.fromHandle.id ?? ''} ${c.fromHandle.type}` : null));
  return useMemo(() => {
    if (from === null) return false;
    const [fromNode = '', fromHandle = '', fromSide] = from.split(' ');
    if (fromNode === nodeId && fromHandle === id) return false;
    if (fromSide === side) return true;
    const candidate =
      side === 'target'
        ? { source: fromNode, target: nodeId, targetHandle: id }
        : { source: nodeId, target: fromNode, targetHandle: fromHandle };
    return !checkConnection(candidate, caps).ok;
  }, [from, caps, nodeId, id, side]);
}

// A round, coloured handle outside the card, with its type's icon and a tooltip naming the port.
export function PortHandle({ nodeId, id, side, type, label, top }: Props) {
  const refused = useRefused(nodeId, id, side);
  const Icon = type ? portIcon[type] : Upload;
  return (
    <Tooltip label={label} side={side === 'target' ? 'left' : 'right'}>
      <Handle
        id={id}
        type={side}
        position={side === 'target' ? Position.Left : Position.Right}
        style={side === 'target' ? { top, left: -20 } : { top, right: -20 }}
        className={`flex! size-6! items-center justify-center text-fg/90 ${type ? portBg[type] : 'bg-raised'} ${refused ? 'refused' : ''}`}
      >
        <Icon className="pointer-events-none size-3.5" strokeWidth={2} />
      </Handle>
    </Tooltip>
  );
}
