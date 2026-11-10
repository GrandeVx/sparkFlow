import type { NodeProps } from '@xyflow/react';
import type { CanvasNode } from '../flow/convert';
import { NodeFrame } from './NodeFrame';
import { ParamsBar } from './ParamsBar';
import { OutputPort } from './PortHandle';
import { Prompt } from './Prompt';

// Text that feeds prompts downstream.
export function TextNode({ id, type, data, selected }: NodeProps<CanvasNode>) {
  return (
    <NodeFrame id={id} type={type} name={data.name} selected={selected} bar={<ParamsBar id={id} params={data.params} specs={{}} />}>
      <div className="relative flex p-4">
        <Prompt id={id} value={data.prompt} placeholder="Write text to use in other nodes" tall />
        <OutputPort nodeId={id} type="text" />
      </div>
    </NodeFrame>
  );
}
