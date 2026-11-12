import { inputPort, nodeType, outputType, type NodeType, type PortType } from '@spark-flow/core';
import { Aperture, AudioLines, Clapperboard, Film, ImageIcon, MapPin, Music, Scaling, Scissors, Sparkles, Type, Upload, UserRound, type LucideIcon } from 'lucide-react';
import { toFlowNode, VOICE_HANDLE, type CanvasNode } from '../flow/convert';

// How each node type is named and drawn.
export const nodeCatalog: Record<NodeType, { label: string; menu: string; icon: LucideIcon; width: number }> = {
  image: { label: 'Image', menu: 'Image generation', icon: ImageIcon, width: 440 },
  video: { label: 'Video', menu: 'Video generation', icon: Clapperboard, width: 440 },
  tts: { label: 'Text to Speech', menu: 'Text to speech', icon: AudioLines, width: 440 },
  music: { label: 'Music', menu: 'Music', icon: Music, width: 440 },
  llm: { label: 'LLM', menu: 'LLM', icon: Sparkles, width: 440 },
  upscale: { label: 'Upscale', menu: 'Upscale video', icon: Scaling, width: 440 },
  frame: { label: 'Frame', menu: 'Frame from video', icon: Aperture, width: 440 },
  trim: { label: 'Trim', menu: 'Trim video or audio', icon: Scissors, width: 440 },
  composition: { label: 'Composition', menu: 'Composition', icon: Film, width: 440 },
  text: { label: 'Text', menu: 'Text', icon: Type, width: 340 },
  upload: { label: 'Upload', menu: 'Upload media', icon: Upload, width: 320 },
  character: { label: 'Character', menu: 'Character', icon: UserRound, width: 340 },
  place: { label: 'Place', menu: 'Place', icon: MapPin, width: 340 },
};

export const portIcon: Record<PortType, LucideIcon> = { image: ImageIcon, video: Clapperboard, audio: AudioLines, text: Type };

// Literal class names so Tailwind sees them.
export const portBg: Record<PortType, string> = {
  image: 'bg-port-image',
  video: 'bg-port-video',
  audio: 'bg-port-audio',
  text: 'bg-port-text',
};

// The type a handle carries: a node's output, or one of its input ports.
export function handleType(node: CanvasNode, handle: { id?: string | null; type: 'source' | 'target' }): PortType | null {
  if (handle.type === 'source') return handle.id === VOICE_HANDLE ? 'audio' : outputType(toFlowNode(node));
  return (node.type && inputPort(node.type, handle.id ?? '')?.type) ?? null;
}

// What the "Add new node" menu offers for an edge dragged out of a handle of `type`.
export type MenuChoice = { type: NodeType; label: string };

export function choicesFor(from: 'source' | 'target', type: PortType): MenuChoice[] {
  const types = Object.keys(nodeCatalog) as NodeType[];
  if (from === 'source') {
    return types
      .filter((one) => nodeType(one).inputs.some((port) => port.type === type))
      .map((one) => ({ type: one, label: nodeCatalog[one].menu }));
  }
  return types
    .filter((one) => (nodeType(one).outputs as readonly PortType[]).includes(type))
    .map((one) => ({ type: one, label: one === 'upload' ? `Upload ${type}` : nodeCatalog[one].menu }));
}
