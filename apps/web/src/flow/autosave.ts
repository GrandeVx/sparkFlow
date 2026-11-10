import { useEffect } from 'react';
import { saveFlow } from '../api/flows';
import { currentFlow, useCanvas } from '../canvas/store';
import { docKey } from './convert';

const DEBOUNCE = 600;
const RETRY = 5000;

// Saves the flow a moment after each change, one save at a time, carrying `rev`.
// On a conflict the server's copy wins; when the server cannot be reached, it retries.
export function useAutosave() {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let saving = false;
    let again = false;
    const { setSaveStatus } = useCanvas.getState();

    const schedule = (delay: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => void flush(), delay);
    };

    async function flush() {
      if (saving) {
        again = true;
        return;
      }
      const flow = currentFlow();
      if (flow === null) return;
      const key = docKey(flow);
      if (key === useCanvas.getState().savedKey) return setSaveStatus('saved');
      saving = true;
      setSaveStatus('saving');
      try {
        const result = await saveFlow(flow);
        if (result.ok) useCanvas.getState().saved(result.flow, key);
        else useCanvas.getState().load(result.flow);
        setSaveStatus(docKey(currentFlow() ?? flow) === useCanvas.getState().savedKey ? 'saved' : 'saving');
      } catch (error) {
        console.error('[autosave] saving the flow failed:', error);
        setSaveStatus('offline');
        schedule(RETRY);
      } finally {
        saving = false;
        if (again) {
          again = false;
          schedule(0);
        }
      }
    }

    const unsubscribe = useCanvas.subscribe((state, previous) => {
      if (state.nodes === previous.nodes && state.edges === previous.edges && state.meta === previous.meta) return;
      const flow = currentFlow();
      if (flow === null || docKey(flow) === state.savedKey) return;
      if (state.saveStatus !== 'offline') setSaveStatus('saving');
      schedule(DEBOUNCE);
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, []);
}
