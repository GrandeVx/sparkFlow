import { useEffect } from 'react';
import { deleteSelection } from './deletion';
import { useCanvas } from './store';

const controls = 'button, a, input, textarea, select, [contenteditable="true"], [role="menu"], [role="menuitem"], [role="dialog"], [role="alertdialog"], [role="listbox"]';

// Whether a key belongs to the canvas: the page itself, the canvas or a node has the focus, not a control in it
// (a button, a field, a menu, the model picker or a dialog), whose keys stay its own.
export function onCanvas(target: EventTarget | null): boolean {
  if (target === document.body) return true;
  return target instanceof HTMLElement && target.closest('.react-flow') !== null && target.closest(controls) === null;
}

// Delete, duplicate, undo and redo for the graph; V and H for the tools.
export function useShortcuts() {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!onCanvas(event.target)) return;
      const canvas = useCanvas.getState();
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      if (key === 'delete' || key === 'backspace') deleteSelection();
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
