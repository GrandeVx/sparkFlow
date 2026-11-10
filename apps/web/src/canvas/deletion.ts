import { create } from 'zustand';
import type { CanvasNode } from '../flow/convert';
import { useCanvas } from './store';

export type PendingDeletion = { ids: string[]; title: string; detail: string };

// A deletion waiting for the user to confirm it.
export const useDeletion = create<{ pending: PendingDeletion | null }>()(() => ({ pending: null }));

const runs = (node: CanvasNode) => node.data.generations.length;
const running = (node: CanvasNode) => node.data.pendingJob !== undefined || node.data.submitting !== undefined;
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

// What deleting `nodes` takes with it on the server, in words; null when nothing but the nodes themselves.
export function deletionOf(nodes: readonly CanvasNode[]): PendingDeletion | null {
  const generations = nodes.reduce((sum, node) => sum + runs(node), 0);
  const jobs = nodes.filter(running).length;
  if (generations === 0 && jobs === 0) return null;
  const its = nodes.length === 1 ? 'its' : 'their';
  const parts = [
    ...(generations > 0 ? [`deletes ${its} ${plural(generations, 'generation')}`] : []),
    ...(jobs > 0 ? [`cancels ${its} ${jobs === 1 ? 'run' : plural(jobs, 'run')}`] : []),
  ];
  const [only] = nodes;
  return {
    ids: nodes.map((node) => node.id),
    title: nodes.length === 1 && only ? `Delete ${only.data.name}?` : `Delete ${nodes.length} nodes?`,
    detail: `This also ${parts.join(' and ')}. It cannot be undone.`,
  };
}

// Deletes the nodes `ids`; when they hold runs the server deletes with them, asks first, and the deletion then
// leaves undo history: undo cannot bring back what the server no longer has.
export function deleteNodes(ids: readonly string[]): void {
  const nodes = useCanvas.getState().nodes.filter((node) => ids.includes(node.id));
  const pending = deletionOf(nodes);
  if (pending === null) useCanvas.getState().removeNodes(ids, false);
  else useDeletion.setState({ pending });
}

// The Delete key: the selected nodes and edges.
export function deleteSelection(): void {
  const selected = useCanvas.getState().nodes.filter((node) => node.selected);
  const pending = deletionOf(selected);
  if (pending === null) useCanvas.getState().removeSelection();
  else useDeletion.setState({ pending });
}

export function confirmDeletion(): void {
  const { pending } = useDeletion.getState();
  if (pending) useCanvas.getState().removeNodes(pending.ids, true);
  useDeletion.setState({ pending: null });
}

export const cancelDeletion = () => useDeletion.setState({ pending: null });
