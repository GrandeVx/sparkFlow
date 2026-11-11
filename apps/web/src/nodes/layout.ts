import { nodeType, type NodeType, type PortDef } from '@spark-flow/core';
import { nodeCatalog } from '../canvas/catalog';

// Node geometry shared by the node components and by placement on the canvas.
export const LABEL_ROW = 24;
// From the card's edge to a handle's centre, outside the card.
export const HANDLE_OUT = 22;
export const HANDLE_STEP = 34;
// The output handle's centre, below the top of the media (or of the body).
export const OUTPUT_TOP = 26;
// The lowest media input's centre, above the bottom of the media; the others stack upwards.
export const MEDIA_INPUT_BOTTOM = 26;
// The text input's centre, below the top of the prompt area: its first line.
export const TEXT_INPUT_TOP = 30;
// The empty top section of an audio node (its takes) and of an LLM node (its answer).
export const AUDIO_EMPTY = 56;
export const ANSWER_EMPTY = 160;
// A Composition node's timeline under its media, with its top border, where its inputs sit beside their tracks
// (Timeline.tsx).
export const TIMELINE_HEIGHT = 105;

// How tall a freshly added node's top section is: a 16:9 media area (with a Composition node's timeline), or the
// empty takes or answer.
export function topHeight(type: NodeType): number {
  if (type === 'tts' || type === 'music') return AUDIO_EMPTY;
  if (type === 'llm') return ANSWER_EMPTY;
  if (type === 'composition') return (nodeCatalog[type].width * 9) / 16 + TIMELINE_HEIGHT;
  return (nodeCatalog[type].width * 9) / 16;
}

// Text inputs sit beside the prompt, the others beside the media.
export const mediaInputs = (type: NodeType): readonly PortDef[] => nodeType(type).inputs.filter((port) => port.type !== 'text');
export const textInputs = (type: NodeType): readonly PortDef[] => nodeType(type).inputs.filter((port) => port.type === 'text');

// Where a handle's centre is, from a freshly added node's top-left corner (its top section still empty).
export function handleOffset(type: NodeType, side: 'source' | 'target', handle: string): { x: number; y: number } {
  const { width } = nodeCatalog[type];
  if (side === 'source') return { x: width + HANDLE_OUT, y: LABEL_ROW + OUTPUT_TOP };
  const media = topHeight(type);
  const text = textInputs(type).findIndex((port) => port.id === handle);
  if (text !== -1) return { x: -HANDLE_OUT, y: LABEL_ROW + media + TEXT_INPUT_TOP + text * HANDLE_STEP };
  const ports = mediaInputs(type);
  const index = Math.max(0, ports.findIndex((port) => port.id === handle));
  return { x: -HANDLE_OUT, y: LABEL_ROW + media - MEDIA_INPUT_BOTTOM - (ports.length - 1 - index) * HANDLE_STEP };
}
