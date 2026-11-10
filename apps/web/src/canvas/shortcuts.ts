import { useEffect } from 'react';
import { useCanvas } from './store';

const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

// Delete, duplicate, undo and redo for the graph; V and H for the tools. Keys typed into fields stay there.
export function useShortcuts() {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (typing(event.target)) return;
      const canvas = useCanvas.getState();
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      if (key === 'delete' || key === 'backspace') canvas.removeSelection();
      else if (mod && key === 'd') canvas.duplicateSelection();
      else if (mod && key === 'z') (event.shiftKey ? canvas.redo : canvas.undo)();
      else if (!mod && key === 'v') canvas.setTool('select');
      else if (!mod && key === 'h') canvas.setTool('hand');
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
