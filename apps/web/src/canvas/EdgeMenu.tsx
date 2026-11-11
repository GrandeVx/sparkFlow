import { Unlink } from 'lucide-react';
import type { MouseEvent } from 'react';
import { create } from 'zustand';
import type { CanvasEdge } from '../flow/convert';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '../ui/Menu';
import { edgeLabel } from './edges';
import { useCanvas } from './store';

// The edge whose menu is open, and where on screen it opens.
const useEdgeMenu = create<{ open: { id: string; x: number; y: number } | null }>()(() => ({ open: null }));

export const openEdgeMenu = (id: string, x: number, y: number) => useEdgeMenu.setState({ open: { id, x, y } });

// Right-click on an edge opens its menu at the pointer. Kept out of the component, like the node's (Canvas.tsx).
export const openEdgeMenuAt = (event: MouseEvent, edge: CanvasEdge) => {
  event.preventDefault();
  openEdgeMenu(edge.id, event.clientX, event.clientY);
};

// An edge's one action: removing it, which undo brings back.
export function EdgeMenu() {
  const open = useEdgeMenu((state) => state.open);
  const label = useCanvas((state) => {
    const edge = open ? state.edges.find((one) => one.id === open.id) : undefined;
    const known = new Map(state.nodes.map((node) => [node.id, { name: node.data.name, type: node.type ?? 'text' }]));
    return edge ? edgeLabel(edge, known) : null;
  });
  if (open === null || label === null) return null;
  return (
    <Menu open onOpenChange={(next) => !next && useEdgeMenu.setState({ open: null })}>
      <MenuTrigger asChild>
        <span aria-hidden className="pointer-events-none fixed size-0" style={{ left: open.x, top: open.y }} />
      </MenuTrigger>
      <MenuContent align="start" sideOffset={4} aria-label={label} onCloseAutoFocus={(event) => event.preventDefault()}>
        <MenuItem icon={<Unlink />} onSelect={() => useCanvas.getState().removeEdges([open.id])}>
          Remove connection
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}
