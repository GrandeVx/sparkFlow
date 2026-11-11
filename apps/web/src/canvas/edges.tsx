import { inputPort, type NodeType, type PortType } from '@spark-flow/core';
import { BaseEdge, getBezierPath, type ConnectionLineComponentProps, type EdgeProps } from '@xyflow/react';
import type { CanvasEdge, CanvasNode } from '../flow/convert';
import { handleType } from './catalog';

const stroke = (type: PortType | null) => `var(--color-port-${type ?? 'text'})`;

// A smooth curve in its port type's colour; selected, light over a glow of that colour. Its width is in index.css,
// so hovering thickens it.
export function TypedEdge({ id, data, selected, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, interactionWidth }: EdgeProps<CanvasEdge>) {
  const [path] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
  const colour = stroke(data?.type ?? null);
  return (
    <>
      {selected && <path d={path} fill="none" strokeWidth={9} strokeLinecap="round" opacity={0.4} pointerEvents="none" style={{ stroke: colour }} />}
      <BaseEdge id={id} path={path} interactionWidth={interactionWidth ?? 16} style={{ stroke: selected ? 'var(--color-selected)' : colour }} />
    </>
  );
}

export const edgeComponents = { typed: TypedEdge };

// What an edge connects, in words: "Connection from Text to Image, prompt". `nodes`: each node's name and type by id.
export function edgeLabel(edge: CanvasEdge, nodes: ReadonlyMap<string, { name: string; type: NodeType }>): string {
  const to = nodes.get(edge.target);
  const port = to && inputPort(to.type, edge.targetHandle ?? '')?.label.toLowerCase();
  return `Connection from ${nodes.get(edge.source)?.name ?? 'a node'} to ${to?.name ?? 'a node'}${port ? `, ${port}` : ''}`;
}

// The edge being dragged: its type's colour, dashed and grey over a handle that refuses it.
export function ConnectionLine({ fromX, fromY, toX, toY, fromPosition, toPosition, fromNode, fromHandle, connectionStatus }: ConnectionLineComponentProps<CanvasNode>) {
  const [path] = getBezierPath({ sourceX: fromX, sourceY: fromY, sourcePosition: fromPosition, targetX: toX, targetY: toY, targetPosition: toPosition });
  const refused = connectionStatus === 'invalid';
  return (
    <path
      d={path}
      fill="none"
      strokeWidth={1.5}
      strokeDasharray={refused ? '4 4' : undefined}
      style={{ stroke: refused ? 'var(--color-fg-subtle)' : stroke(handleType(fromNode, fromHandle)) }}
    />
  );
}
