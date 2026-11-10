import { nodeOptions, selectedGeneration, type MediaAsset } from '@spark-flow/core';
import type { NodeProps } from '@xyflow/react';
import { useCapabilities } from '../api/studio';
import { nodeCatalog } from '../canvas/catalog';
import { useCanvas } from '../canvas/store';
import type { CanvasNode } from '../flow/convert';
import { Media, MediaEmpty } from './Media';
import { NodeFrame } from './NodeFrame';
import { paramValue, ParamsBar } from './ParamsBar';
import { Prompt } from './Prompt';
import { RunButton } from './RunButton';

// Image and Video: media on top, prompt and Run below, params under the card when selected.
export function GenerateNode({ id, type, data, selected }: NodeProps<CanvasNode>) {
  const caps = useCapabilities();
  // An Image node with pictures connected runs as an edit, which offers other params.
  const editing = useCanvas((state) => type === 'image' && state.edges.some((e) => e.target === id && e.targetHandle === 'images'));
  const specs = caps ? nodeOptions(type, caps, editing).params : {};
  const modelSpec = specs.image_model;
  const modelValue = modelSpec && paramValue(data.params, 'image_model', modelSpec);
  const model = modelSpec?.options.find((option) => option.value === modelValue)?.label;
  const media = selectedGeneration({ ...data, id, type, position: { x: 0, y: 0 } })?.assets.find(
    (asset): asset is MediaAsset => asset.type !== 'text',
  );
  const { icon, label } = nodeCatalog[type];
  const noun = label.toLowerCase();

  return (
    <NodeFrame
      id={id}
      type={type}
      data={data}
      selected={selected}
      model={model}
      bar={<ParamsBar id={id} params={data.params} specs={specs} />}
    >
      {media ? <Media asset={media} /> : <MediaEmpty icon={icon} text={`Your ${noun} will appear here`} />}
      <div className="flex items-end gap-3 p-3.5 pl-4">
        <Prompt id={id} value={data.prompt} placeholder={`Describe the ${noun} you want`} />
        <RunButton />
      </div>
    </NodeFrame>
  );
}
