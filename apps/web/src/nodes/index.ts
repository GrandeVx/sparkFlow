import type { NodeType } from '@spark-flow/core';
import type { NodeTypes } from '@xyflow/react';
import { GenerateNode } from './GenerateNode';
import { TextNode } from './TextNode';
import { UploadNode } from './UploadNode';

export const nodeComponents = {
  image: GenerateNode,
  video: GenerateNode,
  tts: GenerateNode,
  music: GenerateNode,
  llm: GenerateNode,
  text: TextNode,
  upload: UploadNode,
} satisfies Record<NodeType, NodeTypes[string]>;
