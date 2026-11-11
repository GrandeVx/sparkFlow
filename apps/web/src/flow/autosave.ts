import { useEffect } from 'react';
import { saveFlow } from '../api/flows';
import { currentFlow, nextRequest, useCanvas } from '../canvas/store';
import { docKey } from './convert';

const DEBOUNCE = 600;
const RETRY = 5000;

let timer: ReturnType<typeof setTimeout> | undefined;
// `conflict`: another copy (a second tab) saved first; its flow replaced this one's. `offline`: no answer, saving
// retries. `refused`: the server will not take the flow (deleted elsewhere); saving stops until the next edit.
export type SaveOutcome = 'saved' | 'conflict' | 'offline' | 'refused';
// Saves run one after another, each carrying the rev the previous one returned.
let chain: Promise<SaveOutcome> = Promise.resolve('saved');
// Counts the conflicts so far: a run compares it before and after its save, to notice a conflict on a save that
// was already on its way when it asked.
let conflicts = 0;
export const conflictCount = () => conflicts;

const dirty = () => {
  const flow = currentFlow();
  return flow !== null && docKey(flow) !== useCanvas.getState().savedKey;
};

// Saves the flow if it changed since the last save.
async function saveOnce(keepalive: boolean): Promise<SaveOutcome> {
  const { setSaveStatus } = useCanvas.getState();
  const flow = currentFlow();
  if (flow === null) return 'saved';
  const key = docKey(flow);
  if (key === useCanvas.getState().savedKey) {
    setSaveStatus('saved');
    return 'saved';
  }
  setSaveStatus('saving');
  const seq = nextRequest();
  try {
    const result = await saveFlow(flow, keepalive);
    if (result.kind === 'refused') {
      setSaveStatus('failed', result.error);
      return 'refused';
    }
    if (result.kind === 'saved') useCanvas.getState().saved(result.flow, key, seq);
    else {
      conflicts += 1;
      useCanvas.getState().load(result.flow, seq);
    }
    setSaveStatus(dirty() ? 'saving' : 'saved');
    return result.kind;
  } catch (error) {
    console.error('[autosave] saving the flow failed:', error);
    setSaveStatus('offline');
    schedule(RETRY);
    return 'offline';
  }
}

function schedule(delay: number) {
  clearTimeout(timer);
  timer = setTimeout(() => void saveNow(), delay);
}

// Saves now, after any save in progress. A run calls this first, so the server runs what the user sees.
export function saveNow(keepalive = false): Promise<SaveOutcome> {
  clearTimeout(timer);
  chain = chain.then(() => saveOnce(keepalive));
  return chain;
}

// Resolves once the saves asked for so far are done: a flow opened after leaving another sees its last save.
export const savesSettled = (): Promise<unknown> => chain;

// Saves the flow a moment after each change. On a conflict the server's copy wins; when the server cannot be
// reached, it retries. Leaving the page or the canvas saves at once; leaving the page asks first while a save is
// pending or failed.
export function useAutosave() {
  useEffect(() => {
    const unsubscribe = useCanvas.subscribe((state, previous) => {
      if (state.nodes === previous.nodes && state.edges === previous.edges && state.meta === previous.meta) return;
      if (!dirty()) return;
      if (state.saveStatus === 'saved' || state.saveStatus === 'saving') state.setSaveStatus('saving');
      schedule(DEBOUNCE);
    });
    const flush = () => {
      if (dirty()) void saveNow(true);
    };
    const onHidden = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (dirty() || useCanvas.getState().saveStatus !== 'saved') event.preventDefault();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      // Leaving the canvas: what waits for the debounce goes now.
      if (dirty()) void saveNow();
      else clearTimeout(timer);
      unsubscribe();
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, []);
}
