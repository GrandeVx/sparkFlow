import { z } from 'zod';
import { layout, type Piece } from './editor';

// Copying from a prompt field puts the prompt on the clipboard twice: as plain text, each mention as its label, for
// other apps; and under this type with its mention tokens and their labels, for prompt fields here.
export const PROMPT_TYPE = 'application/x-spark-flow-prompt';

const copiedSchema = z.object({ prompt: z.string(), labels: z.record(z.string(), z.string()) });
export type Copied = z.infer<typeof copiedSchema>;

const textOf = (pieces: readonly Piece[], label: (edge: string) => string) =>
  pieces.map((piece) => (piece.kind === 'text' ? piece.text : piece.kind === 'break' ? '\n' : `@${label(piece.edge)}`)).join('');

// What copying `prompt` (a selection's serialised prompt) puts on the clipboard. `label` names a mentioned input.
export function copied(prompt: string, label: (edge: string) => string): { text: string; data: string } {
  const pieces = layout(prompt);
  const edges = pieces.flatMap((piece) => (piece.kind === 'mention' ? [piece.edge] : []));
  const labels = Object.fromEntries(edges.map((edge) => [edge, label(edge)]));
  // layout() adds a break for a prompt ending in one, which a field needs and the clipboard does not.
  const text = textOf(prompt.endsWith('\n') ? pieces.slice(0, -1) : pieces, (edge) => labels[edge] ?? '');
  return { text, data: JSON.stringify({ prompt, labels }) };
}

// What pasting `data` (our clipboard type) into a field gives: its mentions of the node's own incoming edges
// (`incoming`, edge to label) stay mentions; any other becomes its label as plain text. Null when `data` is not ours.
export function pasted(data: string, incoming: ReadonlyMap<string, string>): Piece[] | null {
  let json: unknown;
  try {
    json = JSON.parse(data);
  } catch {
    return null;
  }
  const parsed = copiedSchema.safeParse(json);
  if (!parsed.success) return null;
  const { prompt, labels } = parsed.data;
  const pieces = layout(prompt);
  return (prompt.endsWith('\n') ? pieces.slice(0, -1) : pieces).map((piece) =>
    piece.kind === 'mention' && !incoming.has(piece.edge) ? { kind: 'text', text: `@${labels[piece.edge] ?? 'input'}` } : piece,
  );
}

const escaped = (text: string) =>
  text.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char);

// `pieces` as markup for the editing commands (so undo takes a paste back in one step). Chips carry their label:
// Chrome mangles the whitespace around an empty one.
export function markup(pieces: readonly Piece[], label: (edge: string) => string): string {
  return pieces
    .map((piece) =>
      piece.kind === 'text'
        ? escaped(piece.text)
        : piece.kind === 'break'
          ? '<br>'
          : // Edge ids are letters, digits, _ and - (core's idSchema): safe inside the markup.
            `<span contenteditable="false" data-edge="${piece.edge.replace(/[^A-Za-z0-9_-]/g, '')}" class="mention">@${escaped(label(piece.edge))}</span>`,
    )
    .join('');
}
