import { useEffect } from 'react';
import { deleteSelection } from './deletion';
import { openEdgeMenu } from './EdgeMenu';
import { openNodeMenu } from './nodeActions';
import { useCanvas } from './store';

const controls = 'button, a, input, textarea, select, [contenteditable="true"], [role="menu"], [role="menuitem"], [role="dialog"], [role="alertdialog"], [role="listbox"]';

// Whether a key belongs to the canvas: the page itself, the canvas or a node has the focus, not a control in it
// (a button, a field, a menu, the model picker or a dialog), whose keys stay its own.
export function onCanvas(target: EventTarget | null): boolean {
  if (target === document.body) return true;
  return target instanceof Element && target.closest('.react-flow') !== null && target.closest(controls) === null;
}

// The menu of the focused edge, at its middle, or of the one selected node, beside it: what right-click opens, from
// the keyboard.
function openSelectedMenu(target: EventTarget | null): boolean {
  const edge = target instanceof Element ? target.closest<SVGGElement>('.react-flow__edge') : null;
  const id = edge?.dataset['id'];
  if (edge && id) {
    const box = edge.getBoundingClientRect();
    openEdgeMenu(id, box.left + box.width / 2, box.top + box.height / 2);
    return true;
  }
  const selected = useCanvas.getState().nodes.filter((node) => node.selected);
  const [only] = selected;
  if (selected.length !== 1 || only === undefined) return false;
  const box = document.querySelector(`.react-flow__node[data-id="${CSS.escape(only.id)}"]`)?.getBoundingClientRect();
  if (box === undefined) return false;
  openNodeMenu(only.id, box.left + 24, box.top + 32);
  return true;
}

// Delete, duplicate, undo and redo for the graph; V and H for the tools; the context menu key or Shift+F10 for the
// focused edge's or the selected node's menu.
export function useShortcuts() {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!onCanvas(event.target)) return;
      const canvas = useCanvas.getState();
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      if (key === 'contextmenu' || (event.shiftKey && key === 'f10')) {
        if (!openSelectedMenu(event.target)) return;
      } else if (key === 'delete' || key === 'backspace') deleteSelection();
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
