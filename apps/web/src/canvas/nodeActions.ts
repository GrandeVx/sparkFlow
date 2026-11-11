import { givesOnly, nodeOutput, type Asset } from '@spark-flow/core';
import { create } from 'zustand';
import { fileUrl } from '../api/studio';
import { toFlowNode, type CanvasNode } from '../flow/convert';
import { shownGeneration } from '../run/history';
import { useRuns } from '../run/runs';

type NodeMenuState = {
  // The node whose menu is open, and where on screen it opens.
  open: { id: string; x: number; y: number } | null;
  // The node whose name is being edited in place.
  renaming: string | null;
};

export const useNodeMenu = create<NodeMenuState>()(() => ({ open: null, renaming: null }));

export const openNodeMenu = (id: string, x: number, y: number) => useNodeMenu.setState({ open: { id, x, y } });
export const closeNodeMenu = () => useNodeMenu.setState({ open: null });
export const startRename = (id: string) => useNodeMenu.setState({ renaming: id });
export const endRename = () => useNodeMenu.setState({ renaming: null });

// What the node shows now and so what Download saves: the take stepped to, else its output.
export function shownAsset(node: CanvasNode): Asset | undefined {
  if (node.type !== undefined && givesOnly(node.type)) return nodeOutput(toFlowNode(node))[0];
  const shown = shownGeneration(toFlowNode(node), useRuns.getState().viewing[node.id]);
  return shown?.status === 'ok' ? shown.assets[0] : undefined;
}

// Saves `asset` to the Mac: a file as Studio serves it, text as a .txt file named after the node.
export function download(asset: Asset, name: string): void {
  const link = document.createElement('a');
  const blob = asset.type === 'text' ? URL.createObjectURL(new Blob([asset.text], { type: 'text/plain' })) : null;
  link.href = blob ?? (asset.type === 'text' ? '' : fileUrl(asset.path));
  link.download = asset.type === 'text' ? `${name || 'text'}.txt` : (asset.path.split('/').at(-1) ?? 'download');
  link.click();
  if (blob !== null) setTimeout(() => URL.revokeObjectURL(blob), 1000);
}
