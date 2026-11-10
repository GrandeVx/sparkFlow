import { nodeType, outputType, type NodeType, type PortType } from '@spark-flow/core';
import type { ReactNode } from 'react';
import { nodeCatalog, portLabel } from '../canvas/catalog';
import { OUTPUT_HANDLE, type NodeData } from '../flow/convert';
import { PortHandle } from './PortHandle';

// The label row sits above the card; handles line up from the card's top edge.
const LABEL_ROW = 24;
const FIRST_HANDLE = LABEL_ROW + 26;
const HANDLE_STEP = 32;

type Props = {
  id: string;
  type: NodeType;
  data: NodeData;
  selected: boolean;
  model?: string | undefined;
  bar?: ReactNode;
  children: ReactNode;
};

export function NodeFrame({ id, type, data, selected, model, bar, children }: Props) {
  const { icon: Icon, width } = nodeCatalog[type];
  const output: PortType | null = outputType({ ...data, id, type, position: { x: 0, y: 0 } });
  return (
    <div className="relative" style={{ width }}>
      <div className="flex items-center justify-between gap-3 px-1 text-xs text-fg-subtle" style={{ height: LABEL_ROW }}>
        <span className="flex min-w-0 items-center gap-1.5">
          <Icon className="size-3.5 shrink-0" strokeWidth={1.75} />
          <span className="truncate">{data.name}</span>
        </span>
        {model && <span className="truncate">{model}</span>}
      </div>
      <div
        className={`overflow-hidden rounded-node border bg-node shadow-node transition-[border-color,box-shadow] ${
          selected ? 'border-selected ring-1 ring-selected' : 'border-line hover:border-line-strong'
        }`}
      >
        {children}
      </div>
      {nodeType(type).inputs.map((port, index) => (
        <PortHandle
          key={port.id}
          nodeId={id}
          id={port.id}
          side="target"
          type={port.type}
          label={portLabel[port.id] ?? port.id}
          top={FIRST_HANDLE + index * HANDLE_STEP}
        />
      ))}
      <PortHandle
        nodeId={id}
        id={OUTPUT_HANDLE}
        side="source"
        type={output}
        label={output ? `Output: ${output}` : 'Output: choose a file first'}
        top={FIRST_HANDLE}
      />
      {selected && bar && <div className="absolute top-full left-1/2 mt-3 -translate-x-1/2">{bar}</div>}
    </div>
  );
}
