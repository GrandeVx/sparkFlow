import type { Install } from '@spark-flow/core';
import { Check, Copy } from 'lucide-react';
import { useRef, useState } from 'react';
import { copyText, selectText } from '../ui/clipboard';

// A shell command to copy. Where the browser cannot copy (no clipboard on plain http and no copy command), the
// command is left selected for the user to copy by hand.
export function Command({ text }: { text: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'selected'>('idle');
  const code = useRef<HTMLElement>(null);
  const copy = async () => {
    const copied = await copyText(text);
    if (!copied && code.current) selectText(code.current);
    setState(copied ? 'copied' : 'selected');
    setTimeout(() => setState('idle'), 2000);
  };
  return (
    <div className="mt-1 flex items-center gap-2 rounded-lg bg-canvas py-1 pr-1 pl-3">
      <code ref={code} className="min-w-0 flex-1 truncate font-mono text-xs text-fg-muted select-all" title={text}>
        {text}
      </code>
      <button
        type="button"
        onClick={() => void copy()}
        aria-label={`Copy ${text}`}
        className="flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-fg-muted hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none"
      >
        {state === 'copied' ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
        {state === 'copied' ? 'Copied' : state === 'selected' ? 'Selected: press ⌘C' : 'Copy'}
      </button>
    </div>
  );
}

// How to install by hand: Studio's commands to copy, its notes as plain text, and where the files come from.
export function InstallText({ install }: { install: Install }) {
  return (
    <>
      {install.commands.map((command) => (
        <Command key={command} text={command} />
      ))}
      {install.notes.map((note) => (
        <p key={note} className="mt-1">
          {note.charAt(0).toUpperCase() + note.slice(1)}
        </p>
      ))}
      {install.sources.length > 0 && <p className="mt-1 text-xs text-fg-subtle">From {install.sources.join(', ')}</p>}
    </>
  );
}
