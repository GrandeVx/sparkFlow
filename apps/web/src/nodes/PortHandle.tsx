import type { PortDef, PortType } from '@spark-flow/core';
import { Handle, Position, useConnection } from '@xyflow/react';
import { Upload } from 'lucide-react';
import { useMemo } from 'react';
import { useCapabilities } from '../api/studio';
import { portBg, portIcon } from '../canvas/catalog';
import { checkConnection } from '../canvas/connect';
import { OUTPUT_HANDLE } from '../flow/convert';
import { Tooltip } from '../ui/Tooltip';
import { HANDLE_OUT, HANDLE_STEP, MEDIA_INPUT_BOTTOM, OUTPUT_TOP, TEXT_INPUT_TOP } from './layout';

type Side = 'source' | 'target';
type Props = { nodeId: string; id: string; side: Side; type: PortType | null; label: string; top: number | string };

// While an edge is being dragged, whether this handle would refuse it.
function useRefused(nodeId: string, id: string, side: Side): boolean {
  const caps = useCapabilities();
  const from = useConnection((c) => (c.inProgress ? `${c.fromNode.id} ${c.fromHandle.id ?? ''} ${c.fromHandle.type}` : null));
  return useMemo(() => {
    if (from === null) return false;
    const [fromNode = '', fromHandle = '', fromSide] = from.split(' ');
    if (fromNode === nodeId && fromHandle === id) return false;
    if (fromSide === side) return true;
    const candidate =
      side === 'target'
        ? { source: fromNode, sourceHandle: fromHandle, target: nodeId, targetHandle: id }
        : { source: nodeId, sourceHandle: id, target: fromNode, targetHandle: fromHandle };
    return !checkConnection(candidate, caps).ok;
  }, [from, caps, nodeId, id, side]);
}

// A round, coloured handle outside the card, with its type's icon and a tooltip naming the port. `top` is from the
// top of the section it sits in.
function PortHandle({ nodeId, id, side, type, label, top }: Props) {
  const refused = useRefused(nodeId, id, side);
  const Icon = type ? portIcon[type] : Upload;
  return (
    <Tooltip label={label} side={side === 'target' ? 'left' : 'right'}>
      <Handle
        id={id}
        type={side}
        position={side === 'target' ? Position.Left : Position.Right}
        style={side === 'target' ? { top, left: -HANDLE_OUT } : { top, right: -HANDLE_OUT }}
        className={`flex! size-[26px]! items-center justify-center text-fg/90 ${type ? portBg[type] : 'bg-raised'} ${refused ? 'refused' : ''}`}
      >
        <Icon className="pointer-events-none size-3.5" strokeWidth={2} />
      </Handle>
    </Tooltip>
  );
}

// Media inputs, stacked up from the bottom of the media section.
// `height`: placed from the top of a section that tall at first and taller later (a Composition's timeline), so they
// stay beside what they were beside.
export function MediaInputs({ nodeId, ports, height }: { nodeId: string; ports: readonly PortDef[]; height?: number }) {
  return ports.map((port, index) => (
    <PortHandle
      key={port.id}
      nodeId={nodeId}
      id={port.id}
      side="target"
      type={port.type}
      label={port.label}
      top={height === undefined ? `calc(100% - ${MEDIA_INPUT_BOTTOM + (ports.length - 1 - index) * HANDLE_STEP}px)` : height - MEDIA_INPUT_BOTTOM - (ports.length - 1 - index) * HANDLE_STEP}
    />
  ));
}

// Text inputs, from the first line of the prompt down.
export function TextInputs({ nodeId, ports }: { nodeId: string; ports: readonly PortDef[] }) {
  return ports.map((port, index) => (
    <PortHandle key={port.id} nodeId={nodeId} id={port.id} side="target" type={port.type} label={port.label} top={TEXT_INPUT_TOP + index * HANDLE_STEP} />
  ));
}

// `handle`: a second output (a Character node's voice), one step below the first.
export function OutputPort({ nodeId, type, handle = OUTPUT_HANDLE }: { nodeId: string; type: PortType | null; handle?: string }) {
  const label = type ? `Output: ${type}` : 'Output: choose a file first';
  const top = OUTPUT_TOP + (handle === OUTPUT_HANDLE ? 0 : HANDLE_STEP);
  return <PortHandle nodeId={nodeId} id={handle} side="source" type={type} label={label} top={top} />;
}
