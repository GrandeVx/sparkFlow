import type { NodeType } from '@spark-flow/core';
import type { NodeTypes } from '@xyflow/react';
import { AudioNode } from './AudioNode';
import { CompositionNode } from './CompositionNode';
import { GenerateNode } from './GenerateNode';
import { LlmNode } from './LlmNode';
import { TextNode } from './TextNode';
import { UploadNode } from './UploadNode';

export const nodeComponents = {
  image: GenerateNode,
  video: GenerateNode,
  tts: AudioNode,
  music: AudioNode,
  llm: LlmNode,
  upscale: GenerateNode,
  composition: CompositionNode,
  text: TextNode,
  upload: UploadNode,
} satisfies Record<NodeType, NodeTypes[string]>;
