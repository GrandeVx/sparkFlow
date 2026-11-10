import { useEffect, useRef, useState } from 'react';
import { endRename, useNodeMenu } from '../canvas/nodeActions';
import { useCanvas } from '../canvas/store';

// The node's name in its label row; a field in its place while it is renamed (Enter keeps, Escape drops).
export function NodeName({ id, name }: { id: string; name: string }) {
  const renaming = useNodeMenu((state) => state.renaming === id);
  const [draft, setDraft] = useState(name);
  // Escape: the blur that follows must not keep the draft.
  const dropped = useRef(false);
  const field = useRef<HTMLInputElement>(null);
  // After the menu that started the rename has closed and let go of the focus.
  useEffect(() => {
    if (!renaming) return;
    const timer = setTimeout(() => field.current?.focus());
    return () => clearTimeout(timer);
  }, [renaming]);
  if (!renaming) return <span className="truncate">{name}</span>;
  const commit = () => {
    if (!dropped.current && draft.trim() !== '') useCanvas.getState().updateNode(id, { name: draft.trim() });
    endRename();
  };
  return (
    <input
      ref={field}
      aria-label="Node name"
      value={draft}
      onFocus={(event) => {
        dropped.current = false;
        setDraft(name);
        event.currentTarget.select();
      }}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key === 'Escape') {
          dropped.current = true;
          event.currentTarget.blur();
        }
      }}
      className="nodrag h-5 min-w-16 rounded-sm bg-hover px-1 text-xs text-fg outline-none field-sizing-content focus-visible:ring-1 focus-visible:ring-focus"
    />
  );
}
