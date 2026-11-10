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

const escaped = (text: string) =>
  text.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char);

// Replaces the typed `@word` with a chip for `edge` and a space, through the editing commands, so undo takes it
// back as one step. The chip goes in with its label: Chrome mangles the whitespace around an empty one.
export function insertMention(query: Query, edge: string, label: string): void {
  const doc = query.node.ownerDocument;
  const range = doc.createRange();
  range.setStart(query.node, query.start);
  range.setEnd(query.node, query.end);
  const selection = doc.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  // Edge ids are letters, digits, _ and - (core's idSchema): safe inside the markup.
  const safe = edge.replace(/[^A-Za-z0-9_-]/g, '');
  doc.execCommand('insertHTML', false, `<span contenteditable="false" data-edge="${safe}" class="mention">@${escaped(label)}</span> `);
}
