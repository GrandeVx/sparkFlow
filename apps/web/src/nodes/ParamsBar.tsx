import { paramValue, withParam, type Catalogue, type MediaAsset, type ParamSpec } from '@spark-flow/core';
import { Download, Ellipsis, Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { fileUrl } from '../api/studio';
import { deleteNodes } from '../canvas/deletion';
import { openNodeMenu } from '../canvas/nodeActions';
import { useCanvas } from '../canvas/store';
import type { NodeData } from '../flow/convert';
import { Tooltip } from '../ui/Tooltip';
import { ModelPicker } from './ModelPicker';
import { ParamMenu, type Value } from './ParamMenu';

export const icon =
  'flex size-8 items-center justify-center rounded-lg text-fg-muted hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none';

// What each param is called in words.
const paramLabels: Record<string, string> = {
  image_model: 'Model',
  quality: 'Engine',
  aspect: 'Aspect',
  preset: 'Size',
  seconds: 'Duration',
  frames: 'Duration',
  size: 'Size',
  engine: 'Engine',
  provider: 'Model',
  backend: 'Method',
  scale: 'Scale',
  color_fix: 'Colour fix',
  megapixels: 'Size',
};
const labelOf = (key: string) => paramLabels[key] ?? key;

type Props = {
  id: string;
  params: NodeData['params'];
  specs: Record<string, ParamSpec>;
  // The node's models, shown first; its param is left out of `specs`.
  catalogue?: Catalogue | null | undefined;
  // What Download saves.
  asset?: MediaAsset | undefined;
  children?: ReactNode;
};

// The compact bar under a selected node: model, params, then node actions.
export function ParamsBar({ id, params, specs, catalogue, asset, children }: Props) {
  const updateNode = useCanvas((state) => state.updateNode);
  const type = useCanvas((state) => state.nodes.find((node) => node.id === id)?.type);
  const set = (key: string, value: Value) => updateNode(id, { params: type ? withParam(type, params, key, value) : { ...params, [key]: value } });
  const model = catalogue ? specs[catalogue.param] : undefined;
  const entries = Object.entries(specs).filter(([key]) => key !== catalogue?.param);
  const before = Boolean(catalogue && model) || entries.length > 0 || Boolean(children);
  return (
    <div data-params-bar className="nodrag flex h-11 items-center gap-0.5 rounded-xl border border-line bg-node px-1.5 whitespace-nowrap shadow-float">
      {catalogue && model && (
        <ModelPicker label={labelOf(catalogue.param)} catalogue={catalogue} value={String(paramValue(params, catalogue.param, model) ?? '')} onChange={(value) => set(catalogue.param, value)} />
      )}
      {entries.map(([key, spec]) => (
        <ParamMenu key={key} label={labelOf(key)} spec={spec} value={paramValue(params, key, spec)} onChange={(value) => set(key, value)} />
      ))}
      {children}
      {before && <span className="mx-1 h-5 w-px bg-line-strong" />}
      {asset && (
        <Tooltip label="Download">
          <a href={fileUrl(asset.path)} download={asset.path.split('/').at(-1)} aria-label="Download" className={icon}>
            <Download className="size-4" strokeWidth={1.75} />
          </a>
        </Tooltip>
      )}
      <Tooltip label="Delete node">
        <button type="button" aria-label="Delete node" onClick={() => deleteNodes([id])} className={icon}>
          <Trash2 className="size-4" strokeWidth={1.75} />
        </button>
      </Tooltip>
      <Tooltip label="More">
        <button
          type="button"
          aria-label="More actions"
          aria-haspopup="menu"
          onClick={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            openNodeMenu(id, box.left, box.bottom);
          }}
          className={icon}
        >
          <Ellipsis className="size-4" strokeWidth={1.75} />
        </button>
      </Tooltip>
    </div>
  );
}
