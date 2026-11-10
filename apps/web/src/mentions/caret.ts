import { markup } from './clipboard';

// An `@` typed just before the caret, at the start of the field or after a space, and the word after it.
const typing = /(?:^|\s)@([^\s@]{0,40})$/;

export type Query = { text: string; node: Text; start: number; end: number; x: number; y: number };

// The mention being typed at the caret in `root`, with where the list opens; null when there is none.
export function mentionQuery(root: HTMLElement): Query | null {
  const selection = root.ownerDocument.getSelection();
  const node = selection?.anchorNode;
  if (!selection?.isCollapsed || !(node instanceof Text) || !root.contains(node)) return null;
  const end = selection.anchorOffset;
  const match = typing.exec(node.data.slice(0, end));
  if (match === null) return null;
  const text = match[1] ?? '';
  const range = root.ownerDocument.createRange();
  range.setStart(node, end - text.length - 1);
  range.setEnd(node, end);
  const box = range.getBoundingClientRect();
  return { text, node, start: end - text.length - 1, end, x: box.left, y: box.bottom };
}

// Replaces the typed `@word` with a chip for `edge` and a space, through the editing commands, so undo takes it
// back as one step.
export function insertMention(query: Query, edge: string, label: string): void {
  const doc = query.node.ownerDocument;
  const range = doc.createRange();
  range.setStart(query.node, query.start);
  range.setEnd(query.node, query.end);
  const selection = doc.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  doc.execCommand('insertHTML', false, `${markup([{ kind: 'mention', edge }], () => label)} `);
}
