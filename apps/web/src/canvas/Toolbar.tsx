import type { NodeType } from '@spark-flow/core';
import { Hand, MousePointer2 } from 'lucide-react';
import { IconButton } from '../ui/IconButton';
import { nodeCatalog } from './catalog';
import { useCanvas } from './store';

const group = 'flex items-center gap-1 rounded-2xl border border-line bg-node p-1.5 shadow-float';

// Bottom centre: the two tools, then one button per node type.
export function Toolbar({ onAdd }: { onAdd: (type: NodeType) => void }) {
  const tool = useCanvas((state) => state.tool);
  const setTool = useCanvas((state) => state.setTool);
  return (
    <div className="absolute bottom-5 left-1/2 z-10 flex -translate-x-1/2 gap-2">
      <div className={group}>
        <IconButton label="Select (V)" active={tool === 'select'} onClick={() => setTool('select')}>
          <MousePointer2 />
        </IconButton>
        <IconButton label="Hand (H)" active={tool === 'hand'} onClick={() => setTool('hand')}>
          <Hand />
        </IconButton>
      </div>
      <div className={group}>
        {(Object.keys(nodeCatalog) as NodeType[]).map((type) => {
          const { menu, icon: Icon } = nodeCatalog[type];
          return (
            <IconButton key={type} label={menu} onClick={() => onAdd(type)}>
              <Icon />
            </IconButton>
          );
        })}
      </div>
    </div>
  );
}
