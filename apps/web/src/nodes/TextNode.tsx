import type { NodeProps } from '@xyflow/react';
import type { CanvasNode } from '../flow/convert';
import { NodeFrame } from './NodeFrame';
import { ParamsBar } from './ParamsBar';
import { Prompt } from './Prompt';

// Text that feeds prompts downstream.
export function TextNode({ id, type, data, selected }: NodeProps<CanvasNode>) {
  return (
    <NodeFrame id={id} type={type} data={data} selected={selected} bar={<ParamsBar id={id} params={data.params} specs={{}} />}>
      <div className="flex p-4">
        <Prompt id={id} value={data.prompt} placeholder="Write text to use in other nodes" tall />
      </div>
    </NodeFrame>
  );
}
