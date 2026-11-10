import type { Capabilities } from './studio';

export const portTypes = ['text', 'image', 'video', 'audio'] as const;
export type PortType = (typeof portTypes)[number];

// A single port takes one edge; a `multi` port takes up to `max` (from Studio's capabilities), or any number.
export type PortDef = {
  id: string;
  type: PortType;
  multi?: true;
  max?: (caps: Capabilities) => number;
};

// `outputs` lists the types a node can produce; an Upload node's actual type is its file's.
export type NodeTypeDef = { inputs: readonly PortDef[]; outputs: readonly PortType[] };

export const nodeTypes = {
  image: {
    inputs: [
      { id: 'prompt', type: 'text' },
      // The first picture is the one edited, the rest are drawn on beside it.
      { id: 'images', type: 'image', multi: true, max: (caps) => caps.edit.pictures },
    ],
    outputs: ['image'],
  },
  video: {
    inputs: [
      { id: 'prompt', type: 'text' },
      { id: 'first', type: 'image' },
      { id: 'last', type: 'image' },
      { id: 'refs', type: 'image', multi: true, max: (caps) => caps.state.reference_limit },
      { id: 'refVideos', type: 'video', multi: true, max: (caps) => caps.state.reference_video_limit },
      { id: 'refAudios', type: 'audio', multi: true, max: (caps) => caps.state.reference_audio_limit },
    ],
    outputs: ['video'],
  },
  text: { inputs: [], outputs: ['text'] },
  upload: { inputs: [], outputs: ['image', 'video', 'audio'] },
} as const satisfies Record<string, NodeTypeDef>;

export type NodeType = keyof typeof nodeTypes;
export const nodeTypeIds = Object.keys(nodeTypes) as [NodeType, ...NodeType[]];

export function nodeType(type: NodeType): NodeTypeDef {
  return nodeTypes[type];
}

export function inputPort(type: NodeType, port: string): PortDef | undefined {
  return nodeType(type).inputs.find((input) => input.id === port);
}
