import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useCanvas } from '../canvas/store';
import { insertMention, mentionQuery, type Query } from './caret';
import { labelChips, render, serialise } from './editor';
import { MentionList } from './MentionList';
import { useMentionables } from './useMentionables';

type Props = { id: string; value: string; placeholder: string; label?: string };

// A node's prompt, where `@` mentions one of its connected inputs. A contenteditable the browser edits itself, so
// typing, undo, IME and the caret behave as in any field; the DOM is written from the prompt only when the prompt
// changes from outside (see editor.ts). Paste takes plain text only.
export function PromptEditor({ id, value, placeholder, label = 'Prompt' }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  // The prompt the DOM shows now, and the last `value` written into it. The DOM is written only when `value`
  // changes to something it does not show: a render with a `value` older than what was just typed (the canvas
  // passes it on a render later) must not take the typing back.
  const shown = useRef<string | null>(null);
  const written = useRef<string | null>(null);
  const composing = useRef(false);
  const [query, setQuery] = useState<Query | null>(null);
  const [active, setActive] = useState(0);
  const listId = useId();
  const inputs = useMentionables(id);
  const options = query ? inputs.filter((one) => one.name.toLowerCase().includes(query.text.toLowerCase())) : [];

  useLayoutEffect(() => {
    const root = ref.current;
    if (root === null) return;
    if (value !== written.current && value !== shown.current) {
      render(root, value);
      shown.current = value;
    }
    written.current = value;
    labelChips(root, (edge) => {
      const input = inputs.find((one) => one.edge === edge);
      return input ? { name: input.name, type: input.type } : null;
    });
  });

  const read = () => {
    const root = ref.current;
    if (root === null) return;
    const next = serialise(root);
    shown.current = next;
    if (next !== value) useCanvas.getState().updateNode(id, { prompt: next });
    setQuery(composing.current ? null : mentionQuery(root));
    setActive(0);
  };

  const pick = (edge: string) => {
    if (query === null) return;
    insertMention(query, edge, inputs.find((one) => one.edge === edge)?.name ?? '');
    read();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (query !== null) {
      const choice = options[active];
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        setActive((now) => (options.length === 0 ? 0 : (now + step + options.length) % options.length));
        return;
      }
      if ((event.key === 'Enter' || event.key === 'Tab') && choice) {
        event.preventDefault();
        pick(choice.edge);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setQuery(null);
        return;
      }
    }
    // A line break, not a new block: the prompt stays one run of text.
    if (event.key === 'Enter') {
      event.preventDefault();
      if (!document.execCommand('insertLineBreak')) document.execCommand('insertText', false, '\n');
    }
  };

  return (
    <div className="relative min-w-0 flex-1">
      <div
        ref={ref}
        role="textbox"
        aria-multiline="true"
        aria-label={label}
        aria-autocomplete="list"
        aria-controls={query ? listId : undefined}
        aria-activedescendant={query && options[active] ? `${listId}-${options[active].edge}` : undefined}
        contentEditable
        suppressContentEditableWarning
        spellCheck
        data-placeholder={placeholder}
        data-empty={value === '' ? '' : undefined}
        onInput={read}
        onKeyDown={onKeyDown}
        onClick={() => setQuery(null)}
        onBlur={() => setQuery(null)}
        onCompositionStart={() => (composing.current = true)}
        onCompositionEnd={() => {
          composing.current = false;
          read();
        }}
        onPaste={(event) => {
          event.preventDefault();
          document.execCommand('insertText', false, event.clipboardData.getData('text/plain'));
        }}
        onDrop={(event) => event.preventDefault()}
        className="prompt-editor nodrag nowheel max-h-60 min-h-10 overflow-y-auto rounded-sm text-sm leading-[1.45] font-medium break-words whitespace-pre-wrap text-fg outline-none focus-visible:ring-2 focus-visible:ring-focus/60 focus-visible:ring-offset-4 focus-visible:ring-offset-node"
      />
      {query && <MentionList id={listId} options={options} active={active} x={query.x} y={query.y} onPick={pick} />}
    </div>
  );
}
