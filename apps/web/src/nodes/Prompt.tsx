import { useCanvas } from '../canvas/store';

// The node's prompt, or a Text node's text. Grows with its content up to a limit, then scrolls.
export function Prompt({ id, value, placeholder, tall = false }: { id: string; value: string; placeholder: string; tall?: boolean }) {
  const updateNode = useCanvas((state) => state.updateNode);
  return (
    <textarea
      aria-label="Prompt"
      value={value}
      rows={1}
      placeholder={placeholder}
      onChange={(event) => updateNode(id, { prompt: event.target.value })}
      className={`nodrag nowheel ${tall ? 'min-h-24' : 'min-h-10'} max-h-60 min-w-0 flex-1 resize-none rounded-sm bg-transparent focus-visible:ring-2 focus-visible:ring-focus/60 focus-visible:ring-offset-4 focus-visible:ring-offset-node text-sm leading-[1.45] font-medium text-fg outline-none field-sizing-content placeholder:text-fg-subtle`}
    />
  );
}
