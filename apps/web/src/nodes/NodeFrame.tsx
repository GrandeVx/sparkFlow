import type { NodeType } from '@spark-flow/core';
import type { ReactNode } from 'react';
import { nodeCatalog } from '../canvas/catalog';
import { LABEL_ROW } from './layout';
import { NodeName } from './NodeName';
import { ChainBadge, StaleMarker } from './NodeMarks';

type Props = {
  id: string;
  type: NodeType;
  name: string;
  selected: boolean;
  model?: string | undefined;
  bar?: ReactNode;
  children: ReactNode;
};

// The label row above the card, the card, and the params bar under it when selected. The card's sections place
// their own handles, beside the media or the prompt they feed, so the card does not clip its children.
export function NodeFrame({ id, type, name, selected, model, bar, children }: Props) {
  const { icon: Icon, width } = nodeCatalog[type];
  return (
    <div className="relative" style={{ width }}>
      <div className="flex items-center justify-between gap-3 px-1 text-xs text-fg-subtle" style={{ height: LABEL_ROW }}>
        <span className="flex min-w-0 items-center gap-1.5">
          <Icon className="size-3.5 shrink-0" strokeWidth={1.75} />
          <NodeName id={id} name={name} />
          <StaleMarker id={id} />
        </span>
        <span className="flex min-w-0 items-center gap-2">
          <ChainBadge id={id} />
          {model && <span className="truncate">{model}</span>}
        </span>
      </div>
      <div
        className={`rounded-node border bg-node shadow-node transition-[border-color,box-shadow] ${
          selected ? 'border-selected ring-1 ring-selected' : 'border-line hover:border-line-strong'
        }`}
      >
        {children}
      </div>
      {selected && bar && <div className="absolute top-full left-1/2 z-10 mt-3 -translate-x-1/2">{bar}</div>}
    </div>
  );
}

// The rounded, clipped box media sits in; `whole` when it is the card's only content.
export const mediaClip = (whole = false) =>
  `overflow-hidden ${whole ? 'rounded-[calc(var(--radius-node)-1px)]' : 'rounded-t-[calc(var(--radius-node)-1px)]'}`;
