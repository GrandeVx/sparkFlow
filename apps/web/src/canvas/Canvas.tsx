import { inputPort, nodeType, type NodeType } from '@spark-flow/core';
import {
  Background,
  BackgroundVariant,
  ReactFlow,
  useReactFlow,
  type Connection,
  type OnConnectEnd,
  type XYPosition,
} from '@xyflow/react';
import { useCallback, useMemo, useState, type DragEvent, type MouseEvent } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useCapabilities } from '../api/studio';
import { handleOffset } from '../nodes/layout';
import type { CanvasEdge, CanvasNode } from '../flow/convert';
import { nodeComponents } from '../nodes';
import { isUploadable, startUpload } from '../upload/startUpload';
import { AddNodeMenu, type DroppedEdge } from './AddNodeMenu';
import { ChainBar } from './ChainBar';
import { ConfirmDelete } from './ConfirmDelete';
import { handleType, nodeCatalog, type MenuChoice } from './catalog';
import { checkConnection, type Candidate } from './connect';
import { EdgeMenu, openEdgeMenuAt } from './EdgeMenu';
import { ConnectionLine, edgeComponents, edgeLabel } from './edges';
import { NodeMenu } from './NodeMenu';
import { openNodeMenu } from './nodeActions';
import { useShortcuts } from './shortcuts';
import { useCanvas } from './store';
import { Toolbar } from './Toolbar';
import { TitlePill, ViewPill } from './TopBar';
import { keepViewport, viewportOf } from './viewport';

// Right-click on a node opens its menu at the pointer. Kept out of the component: React Flow hands it to every node,
// and a new function each render would re-render them all.
const openMenuAt = (event: MouseEvent, node: CanvasNode) => {
  event.preventDefault();
  openNodeMenu(node.id, event.clientX, event.clientY);
};

export function Canvas() {
  const { nodes, edges, tool } = useCanvas(useShallow((state) => ({ nodes: state.nodes, edges: state.edges, tool: state.tool })));
  // Read once: the canvas opens there and React Flow keeps the view from then on.
  const [opened] = useState(() => {
    const meta = useCanvas.getState().meta;
    return meta && { id: meta.id, viewport: viewportOf(meta.id, meta.viewport) };
  });
  // Each edge read out by what it connects ("Connection from Text to Image, prompt"), not by its id. Worked out again
  // only when an edge, or a node's name or type, changes: a drag keeps the same edges, so React Flow redraws none.
  const names = JSON.stringify(nodes.map((node) => [node.id, node.type, node.data.name]));
  const known = useMemo(
    () => new Map(useCanvas.getState().nodes.map((node) => [node.id, { name: node.data.name, type: node.type ?? 'text' }])),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `names` says when what it reads changed
    [names],
  );
  const labelled = useMemo(() => edges.map((edge) => ({ ...edge, ariaLabel: edgeLabel(edge, known) })), [edges, known]);
  const canvas = useCanvas.getState;
  const caps = useCapabilities();
  const { screenToFlowPosition } = useReactFlow<CanvasNode, CanvasEdge>();
  const [dropped, setDropped] = useState<DroppedEdge | null>(null);
  useShortcuts();

  const connect = useCallback(
    (candidate: Candidate) => {
      if (!checkConnection(candidate, caps).ok) return;
      const target = canvas().nodes.find((node) => node.id === candidate.target);
      const port = target?.type && inputPort(target.type, candidate.targetHandle ?? '');
      if (port) canvas().addEdge({ source: candidate.source, target: candidate.target, port: port.id, type: port.type });
    },
    [caps, canvas],
  );

  const onConnectEnd: OnConnectEnd = (event, state) => {
    if (state.isValid || state.toNode || !state.fromNode || !state.fromHandle) return;
    const fromId = state.fromNode.id;
    const fromNode = canvas().nodes.find((node) => node.id === fromId);
    const type = fromNode ? handleType(fromNode, state.fromHandle) : null;
    if (type === null) return;
    const point = 'changedTouches' in event ? event.changedTouches[0] : event;
    if (!point) return;
    const screen = { x: point.clientX, y: point.clientY };
    const from = { node: state.fromNode.id, handle: state.fromHandle.id ?? '', side: state.fromHandle.type, type };
    setDropped({ screen, flow: screenToFlowPosition(screen), from });
  };

  // Creates the picked node with the handle the edge connects to under the drop point, and connects it where core
  // allows. Dragged from an output, the edge goes into the first input of its type the new node takes.
  const pick = ({ type }: MenuChoice) => {
    if (!dropped) return;
    const { flow, from } = dropped;
    const port = nodeType(type).inputs.find((one) => one.type === from.type)?.id ?? '';
    const handle = from.side === 'target' ? handleOffset(type, 'source', '') : handleOffset(type, 'target', port);
    const id = canvas().addNode(type, { x: flow.x - handle.x, y: flow.y - handle.y });
    if (from.side === 'target') connect({ source: id, target: from.node, targetHandle: from.handle });
    else if (port) connect({ source: from.node, target: id, targetHandle: port });
    setDropped(null);
  };

  const addAtCentre = (type: NodeType) => {
    const centre = screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
    const start = { x: centre.x - nodeCatalog[type].width / 2, y: centre.y - 160 };
    // Step past nodes already dropped here, so repeated adds do not stack exactly.
    const taken = (n: number) => canvas().nodes.some((node) => Math.hypot(node.position.x - start.x - n * 32, node.position.y - start.y - n * 32) < 8);
    let step = 0;
    while (taken(step)) step += 1;
    canvas().addNode(type, { x: start.x + step * 32, y: start.y + step * 32 });
  };

  const onDragOver = (event: DragEvent) => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  };

  // Each media file dropped on the canvas becomes an Upload node at the drop point.
  const onDrop = (event: DragEvent) => {
    const files = [...event.dataTransfer.files].filter(isUploadable);
    if (files.length === 0) return;
    event.preventDefault();
    const at: XYPosition = screenToFlowPosition({ x: event.clientX, y: event.clientY });
    files.forEach((file, index) => {
      const id = canvas().addNode('upload', { x: at.x + index * 40, y: at.y + index * 40 });
      void startUpload(id, file);
    });
  };

  return (
    <div className="relative h-full w-full" onDragOver={onDragOver} onDrop={onDrop}>
      <ReactFlow<CanvasNode, CanvasEdge>
        nodes={nodes}
        edges={labelled}
        nodeTypes={nodeComponents}
        edgeTypes={edgeComponents}
        onNodesChange={useCanvas.getState().onNodesChange}
        onEdgesChange={useCanvas.getState().onEdgesChange}
        onNodeDragStart={() => canvas().checkpoint()}
        onNodeContextMenu={openMenuAt}
        onEdgeContextMenu={openEdgeMenuAt}
        onConnect={(connection: Connection) => connect(connection)}
        onConnectEnd={onConnectEnd}
        isValidConnection={(connection) => checkConnection(connection, caps).ok}
        connectionLineComponent={ConnectionLine}
        connectionRadius={28}
        defaultViewport={opened?.viewport ?? { x: 0, y: 0, zoom: 1 }}
        onMoveEnd={(_, next) => opened && keepViewport(opened.id, next)}
        colorMode="dark"
        deleteKeyCode={null}
        selectionKeyCode={null}
        multiSelectionKeyCode={['Meta', 'Shift']}
        selectionOnDrag={tool === 'select'}
        panOnDrag={tool === 'hand' ? true : [1, 2]}
        nodesDraggable={tool === 'select'}
        panOnScroll
        minZoom={0.1}
        maxZoom={2}
        className={tool === 'hand' ? 'cursor-grab' : ''}
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1.4} color="var(--color-dot)" />
      </ReactFlow>
      <TitlePill />
      <ChainBar />
      <ViewPill />
      <Toolbar onAdd={addAtCentre} />
      {dropped && <AddNodeMenu drop={dropped} onPick={pick} onClose={() => setDropped(null)} />}
      <NodeMenu />
      <EdgeMenu />
      <ConfirmDelete />
    </div>
  );
}

