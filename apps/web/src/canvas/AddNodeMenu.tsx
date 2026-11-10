import type { PortType } from '@spark-flow/core';
import type { XYPosition } from '@xyflow/react';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from '../ui/Menu';
import { choicesFor, nodeCatalog, type MenuChoice } from './catalog';

// An edge dropped on empty canvas: where, and which handle it came from.
export type DroppedEdge = {
  screen: XYPosition;
  flow: XYPosition;
  from: { node: string; handle: string; side: 'source' | 'target'; type: PortType };
};

export function AddNodeMenu({ drop, onPick, onClose }: { drop: DroppedEdge; onPick: (choice: MenuChoice) => void; onClose: () => void }) {
  return (
    <Menu open onOpenChange={(open) => !open && onClose()}>
      <MenuTrigger asChild>
        <span aria-hidden className="pointer-events-none fixed size-0" style={{ left: drop.screen.x, top: drop.screen.y }} />
      </MenuTrigger>
      <MenuContent side="right" align="start" sideOffset={4}>
        <MenuLabel>Add new node</MenuLabel>
        {choicesFor(drop.from.side, drop.from.type).map((choice) => {
          const Icon = nodeCatalog[choice.type].icon;
          return (
            <MenuItem key={choice.type} icon={<Icon />} onSelect={() => onPick(choice)}>
              {choice.label}
            </MenuItem>
          );
        })}
      </MenuContent>
    </Menu>
  );
}
