import type { Capabilities } from './studio';

export const portTypes = ['text', 'image', 'video', 'audio'] as const;
export type PortType = (typeof portTypes)[number];

// A single port takes one edge; a `multi` port takes up to `max` (from Studio's capabilities), or any number.
export type PortDef = {
  id: string;
  // What the UI calls the port.
  label: string;
  type: PortType;
  multi?: true;
  max?: (caps: Capabilities) => number;
};

// `outputs` lists the types a node can produce; an Upload node's actual type is its file's. A node may give several
// assets, of one type or more (a Character node's pictures and voice): a multi port takes all of those of its type,
// a single port the first (inputs.ts).
export type NodeTypeDef = { inputs: readonly PortDef[]; outputs: readonly PortType[] };

export const nodeTypes = {
  image: {
    inputs: [
      { id: 'prompt', label: 'Prompt', type: 'text' },
      // The first picture is the one edited, the rest are drawn on beside it.
      { id: 'images', label: 'Images', type: 'image', multi: true, max: (caps) => caps.edit.pictures },
    ],
    outputs: ['image'],
  },
  video: {
    inputs: [
      { id: 'prompt', label: 'Prompt', type: 'text' },
      { id: 'first', label: 'First frame', type: 'image' },
      { id: 'last', label: 'Last frame', type: 'image' },
      { id: 'refs', label: 'Reference images', type: 'image', multi: true, max: (caps) => caps.state.reference_limit },
      { id: 'refVideos', label: 'Reference videos', type: 'video', multi: true, max: (caps) => caps.state.reference_video_limit },
      { id: 'refAudios', label: 'Reference audio', type: 'audio', multi: true, max: (caps) => caps.state.reference_audio_limit },
    ],
    outputs: ['video'],
  },
  tts: {
    inputs: [
      { id: 'text', label: 'Text', type: 'text' },
      // A voice to clone: Studio needs the speaker's consent for it (the node's `consent` param, see adapters/tts.ts).
      { id: 'voice', label: 'Voice', type: 'audio' },
    ],
    outputs: ['audio'],
  },
  music: {
    inputs: [
      // The style of the song.
      { id: 'caption', label: 'Style', type: 'text' },
      { id: 'lyrics', label: 'Lyrics', type: 'text' },
    ],
    outputs: ['audio'],
  },
  llm: {
    inputs: [
      { id: 'prompt', label: 'Prompt', type: 'text' },
      { id: 'context', label: 'Context', type: 'text', multi: true },
      { id: 'images', label: 'Images', type: 'image', multi: true },
    ],
    outputs: ['text'],
  },
  // Required: an Upscale node without a video does not run (adapters/upscale.ts).
  upscale: { inputs: [{ id: 'video', label: 'Video', type: 'video' }], outputs: ['video'] },
  // A still from the connected clip, at `params.at` (frame.ts). Required, as for Upscale.
  frame: { inputs: [{ id: 'video', label: 'Video', type: 'video' }], outputs: ['image'] },
  // A part of the connected clip or sound, from `params.from` to `params.to` (trim.ts): one of the two ports is
  // connected, and the node gives what it takes (`params.media`, see outputTypes).
  trim: {
    inputs: [
      { id: 'video', label: 'Video', type: 'video' },
      { id: 'audio', label: 'Audio', type: 'audio' },
    ],
    outputs: ['video', 'audio'],
  },
  // The clips in the order and with the trims the node keeps, and the audio tracks mixed under them (composition.ts).
  // The audio port's id is the one it had when it took one song.
  composition: {
    inputs: [
      { id: 'clips', label: 'Clips', type: 'video', multi: true },
      { id: 'soundtrack', label: 'Audio', type: 'audio', multi: true },
    ],
    outputs: ['video'],
  },
  text: { inputs: [], outputs: ['text'] },
  upload: { inputs: [], outputs: ['image', 'video', 'audio'] },
  // A library entry (library.ts): a character's pictures (face, front, back) and its voice, a place's plate.
  character: { inputs: [], outputs: ['image', 'audio'] },
  place: { inputs: [], outputs: ['image'] },
} as const satisfies Record<string, NodeTypeDef>;

export type NodeType = keyof typeof nodeTypes;
export const nodeTypeIds = Object.keys(nodeTypes) as [NodeType, ...NodeType[]];

export function nodeType(type: NodeType): NodeTypeDef {
  return nodeTypes[type];
}

// The port whose text goes before a node's own prompt, and whose mentioned edges are written into it instead.
export const promptPort: Partial<Record<NodeType, string>> = {
  image: 'prompt',
  video: 'prompt',
  tts: 'text',
  music: 'caption',
  llm: 'prompt',
};

// Node types that only give what they hold (a text, a file, a library entry): they never run, and a "Run from here"
// started at one runs the nodes it feeds.
export const givesOnly = (type: NodeType): boolean => type === 'text' || type === 'upload' || type === 'character' || type === 'place';

export function inputPort(type: NodeType, port: string): PortDef | undefined {
  return nodeType(type).inputs.find((input) => input.id === port);
}
