import { mentionToken } from '@spark-flow/core';

// A prompt field is a contenteditable holding text, line breaks and mention chips. The prompt is stored as plain text
// with each mention as core's token; this module turns one into the other.

export type Piece = { kind: 'text'; text: string } | { kind: 'break' } | { kind: 'mention'; edge: string };

// Core's token (see mentionToken), matched here to split a prompt into pieces.
const token = /\{\{edge:([A-Za-z0-9_-]{1,64})\}\}/g;

// The pieces that show `prompt`. A prompt ending in a line break gets one more, which a browser needs to show the
// empty last line, and which serialise() drops again.
export function layout(prompt: string): Piece[] {
  const pieces: Piece[] = [];
  const text = (chunk: string) =>
    chunk.split('\n').forEach((line, i) => {
      if (i > 0) pieces.push({ kind: 'break' });
      if (line !== '') pieces.push({ kind: 'text', text: line });
    });
  let at = 0;
  for (const match of prompt.matchAll(token)) {
    text(prompt.slice(at, match.index));
    pieces.push({ kind: 'mention', edge: match[1] ?? '' });
    at = match.index + match[0].length;
  }
  text(prompt.slice(at));
  if (prompt.endsWith('\n')) pieces.push({ kind: 'break' });
  return pieces;
}

// The parts of a DOM node serialise() reads, so tests can pass plain objects.
export type DomLike = {
  nodeType: number;
  nodeName: string;
  nodeValue: string | null;
  childNodes: ArrayLike<DomLike>;
  getAttribute?(name: string): string | null;
};

const TEXT_NODE = 3;
const blocks = new Set(['DIV', 'P']);

// The prompt a field holds. Besides what render() makes, it reads what a browser may leave after editing: a line
// as a <div> or <p>, a <br> closing the field's last line (dropped), stray zero-width spaces, no-break spaces.
export function serialise(root: DomLike): string {
  const out: Piece[] = [];
  const walk = (node: DomLike) => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === TEXT_NODE) {
        // A browser may write a typed space as a no-break space; the prompt keeps a plain one.
        const text = (child.nodeValue ?? '').replaceAll('\u200b', '').replaceAll('\u00a0', ' ');
        if (text !== '') out.push({ kind: 'text', text });
        continue;
      }
      const edge = child.getAttribute?.('data-edge');
      if (edge) out.push({ kind: 'mention', edge });
      else if (child.nodeName === 'BR') out.push({ kind: 'break' });
      else {
        if (blocks.has(child.nodeName) && out.length > 0 && out.at(-1)?.kind !== 'break') out.push({ kind: 'break' });
        walk(child);
      }
    }
  };
  walk(root);
  if (out.at(-1)?.kind === 'break') out.pop();
  return out.map((piece) => (piece.kind === 'text' ? piece.text : piece.kind === 'break' ? '\n' : mentionToken(piece.edge))).join('');
}

// A chip's DOM: not editable inside, so the caret steps over it and Backspace takes it whole.
export function chipElement(doc: Document, edge: string): HTMLElement {
  const chip = doc.createElement('span');
  chip.contentEditable = 'false';
  chip.dataset['edge'] = edge;
  chip.className = 'mention';
  return chip;
}

// Fills `root` with the DOM for `prompt`. Chips are labelled afterwards (see labelChips).
export function render(root: HTMLElement, prompt: string): void {
  const doc = root.ownerDocument;
  root.replaceChildren(
    ...layout(prompt).map((piece) =>
      piece.kind === 'text' ? doc.createTextNode(piece.text) : piece.kind === 'break' ? doc.createElement('br') : chipElement(doc, piece.edge),
    ),
  );
}

export type ChipLabel = { name: string; type: string } | null;

// Writes each chip's label and type; a chip whose edge `label` does not know is shown as broken.
export function labelChips(root: HTMLElement, label: (edge: string) => ChipLabel): void {
  for (const chip of root.querySelectorAll<HTMLElement>('[data-edge]')) {
    const known = label(chip.dataset['edge'] ?? '');
    const text = known ? `@${known.name}` : '@missing input';
    if (chip.textContent !== text) chip.textContent = text;
    if (known) {
      chip.dataset['type'] = known.type;
      delete chip.dataset['broken'];
      chip.removeAttribute('title');
    } else {
      chip.dataset['broken'] = '';
      chip.title = 'This input is no longer connected: connect it again or delete the mention';
    }
  }
}
