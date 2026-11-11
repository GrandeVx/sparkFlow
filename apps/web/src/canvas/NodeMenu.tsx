import { useReactFlow } from '@xyflow/react';
import { Copy, Download, Focus, Pencil, Play, SkipForward, Trash2, X } from 'lucide-react';
import { toFlowNode } from '../flow/convert';
import { shownGeneration } from '../run/history';
import { runFrom, runNode, useRuns } from '../run/runs';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '../ui/Menu';
import { deleteGenerationOf, deleteNodes } from './deletion';
import { closeNodeMenu, download, shownAsset, startRename, useNodeMenu } from './nodeActions';
import { runActions } from './runActions';
import { useCanvas } from './store';

// A node's actions, at the pointer (right-click) or under the params bar's "more" button.
export function NodeMenu() {
  const open = useNodeMenu((state) => state.open);
  const node = useCanvas((state) => (open ? state.nodes.find((one) => one.id === open.id) : undefined));
  const viewing = useRuns((state) => (open ? state.viewing[open.id] : undefined));
  // A running "Run from here" refuses a single run of its nodes, and another chain.
  const chain = useCanvas((state) => (state.meta?.chain?.status === 'running' ? state.meta.chain : undefined));
  const { fitView } = useReactFlow();
  if (open === null || node === undefined) return null;

  const busy = node.data.pendingJob !== undefined || node.data.submitting !== undefined || chain?.steps.some((step) => step.node === node.id) === true;
  const asset = shownAsset(node);
  const shown = shownGeneration(toFlowNode(node), viewing);
  const actions = runActions(node.type ?? 'text', { busy, chainRunning: chain !== undefined, hasGeneration: shown !== undefined });

  return (
    <Menu open onOpenChange={(next) => !next && closeNodeMenu()}>
      <MenuTrigger asChild>
        <span aria-hidden className="pointer-events-none fixed size-0" style={{ left: open.x, top: open.y }} />
      </MenuTrigger>
      <MenuContent
        align="start"
        sideOffset={4}
        aria-label={`${node.data.name} actions`}
        // The trigger is a point on screen: focus stays where the action puts it (the rename field, the canvas).
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        {actions.run !== undefined && (
          <MenuItem icon={<Play />} disabled={!actions.run} onSelect={() => void runNode(node.id)}>
            Run
          </MenuItem>
        )}
        <MenuItem icon={<SkipForward />} disabled={!actions.runFrom} onSelect={() => void runFrom(node.id)}>
          Run from here
        </MenuItem>
        <MenuItem icon={<Download />} disabled={asset === undefined} onSelect={() => asset && download(asset, node.data.name)}>
          Download
        </MenuItem>
        <MenuSeparator />
        <MenuItem icon={<Pencil />} onSelect={() => startRename(node.id)}>
          Rename
        </MenuItem>
        <MenuItem icon={<Copy />} onSelect={() => useCanvas.getState().duplicateNodes([node.id])}>
          Duplicate
        </MenuItem>
        <MenuItem icon={<Focus />} onSelect={() => void fitView({ nodes: [{ id: node.id }], padding: 0.4, maxZoom: 1.2, duration: 300 })}>
          Focus node
        </MenuItem>
        <MenuSeparator />
        {actions.deleteGeneration !== undefined && (
          <MenuItem icon={<X />} disabled={!actions.deleteGeneration} onSelect={() => shown && deleteGenerationOf(node.id, shown.id)}>
            Delete generation
          </MenuItem>
        )}
        <MenuItem icon={<Trash2 />} onSelect={() => deleteNodes([node.id])}>
          Delete node
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}
