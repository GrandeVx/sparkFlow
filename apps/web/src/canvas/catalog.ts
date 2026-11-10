import { inputPort, nodeType, outputType, type NodeType, type PortType } from '@spark-flow/core';
import { AudioLines, Clapperboard, ImageIcon, Type, Upload, type LucideIcon } from 'lucide-react';
import { toFlowNode, type CanvasNode } from '../flow/convert';

// How each node type is named and drawn.
export const nodeCatalog: Record<NodeType, { label: string; menu: string; icon: LucideIcon; width: number }> = {
  image: { label: 'Image', menu: 'Image generation', icon: ImageIcon, width: 360 },
  video: { label: 'Video', menu: 'Video generation', icon: Clapperboard, width: 360 },
  text: { label: 'Text', menu: 'Text', icon: Type, width: 300 },
  upload: { label: 'Upload', menu: 'Upload media', icon: Upload, width: 300 },
};

export const portIcon: Record<PortType, LucideIcon> = { image: ImageIcon, video: Clapperboard, audio: AudioLines, text: Type };

// Literal class names so Tailwind sees them.
export const portBg: Record<PortType, string> = {
  image: 'bg-port-image',
  video: 'bg-port-video',
  audio: 'bg-port-audio',
  text: 'bg-port-text',
};

export const portLabel: Record<string, string> = {
  prompt: 'Prompt',
  images: 'Images',
  first: 'First frame',
  last: 'Last frame',
  refs: 'Reference images',
  refVideos: 'Reference videos',
  refAudios: 'Reference audio',
};

// The type a handle carries: a node's output, or one of its input ports.
export function handleType(node: CanvasNode, handle: { id?: string | null; type: 'source' | 'target' }): PortType | null {
  if (handle.type === 'source') return outputType(toFlowNode(node));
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
