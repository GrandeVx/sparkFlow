import type { Flow } from '@spark-flow/core';
import { useEffect } from 'react';
import { create } from 'zustand';
import { changeFlow, saveFlow } from '../api/flows';
import { currentFlow, nextRequest, useCanvas } from '../canvas/store';
import { docChanged, docKey, type CanvasNode } from './convert';

const DEBOUNCE = 600;
const RETRY = 5000;

let timer: ReturnType<typeof setTimeout> | undefined;
// Whether a canvas is open: only then does a failed save of the open flow retry on its own.
let mounted = false;
// `conflict`: another copy (a second tab) saved first; its flow replaced this one's. `offline`: no answer, saving
// retries. `refused`: the server will not take the flow (deleted elsewhere); saving stops until the next edit.
export type SaveOutcome = 'saved' | 'conflict' | 'offline' | 'refused';
// Saves run one after another, each carrying the rev the previous one returned.
let chain: Promise<SaveOutcome> = Promise.resolve('saved');
// Counts the conflicts so far: a run compares it before and after its save, to notice a conflict on a save that
// was already on its way when it asked.
let conflicts = 0;
export const conflictCount = () => conflicts;

// Per flow, what the server last confirmed from this page: its rev and the docKey of what was saved. A save that
// outlives its canvas carries its own flow, and takes the rev from here.
const confirmed = new Map<string, { rev: number; key: string }>();
const confirm = (flow: Flow, key: string) => {
  const known = confirmed.get(flow.id);
  if (known === undefined || flow.rev >= known.rev) confirmed.set(flow.id, { rev: flow.rev, key });
};

// The saves of flows the user left before they were stored, by flow id; each resolves once stored or given up.
const leaving = new Map<string, Promise<void>>();

// What the user is told about the changes of a flow they left: still being saved (`retrying`, the server did not
// answer) or not saved at all (`failed`, with why).
export type LeftSave = { name: string; state: 'retrying' | 'failed'; error?: string };
export const useLeftSaves = create<{ saves: Record<string, LeftSave> }>()(() => ({ saves: {} }));
const tell = (id: string, save: LeftSave | null) =>
  useLeftSaves.setState(({ saves }) => ({
    saves: save ? { ...saves, [id]: save } : Object.fromEntries(Object.entries(saves).filter(([key]) => key !== id)),
  }));
export const dismissLeftSave = (id: string) => tell(id, null);
// Something for a flow the user left did not reach it.
export const leftFailed = (id: string, name: string, error: string) => tell(id, { name, state: 'failed', error });

const isOpen = (id: string) => useCanvas.getState().meta?.id === id;
// Whether the open flow may have changed since its last save started (see docChanged); its docKey is worked out
// only when a save runs.
let changed = false;
const dragging = (nodes: readonly CanvasNode[]) => nodes.some((node) => node.dragging === true);
const dirty = () => {
  const flow = currentFlow();
  return flow !== null && docKey(flow) !== useCanvas.getState().savedKey;
};
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Saves the open flow if it changed since the last save. The answer is applied only while that flow is still open:
// a late answer for a flow the user left must not land in the next one.
async function saveOnce(keepalive: boolean): Promise<SaveOutcome> {
  const flow = currentFlow();
  if (flow === null) return 'saved';
  const { id } = flow;
  changed = false;
  const key = docKey(flow);
  if (key === useCanvas.getState().savedKey) {
    useCanvas.getState().setSaveStatus('saved');
    return 'saved';
  }
  useCanvas.getState().setSaveStatus('saving');
  const seq = nextRequest();
  try {
    const result = await saveFlow(flow, keepalive);
    if (result.kind === 'saved') confirm(result.flow, key);
    if (!isOpen(id)) return result.kind;
    const canvas = useCanvas.getState();
    if (result.kind === 'refused') {
      canvas.setSaveStatus('failed', result.error);
      return 'refused';
    }
    if (result.kind === 'saved') canvas.saved(result.flow, key, seq);
    else {
      conflicts += 1;
      changed = false;
      canvas.load(result.flow, seq);
    }
    useCanvas.getState().setSaveStatus(changed ? 'saving' : 'saved');
    return result.kind;
  } catch (error) {
    console.error('[autosave] saving the flow failed:', error);
    if (isOpen(id)) {
      useCanvas.getState().setSaveStatus('offline');
      if (mounted) schedule(RETRY);
    }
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

// Saves `flow`, a copy of the canvas the user just left, after the saves already asked for; until the server
// answers it retries, whatever is open meanwhile. A conflict (another window saved) or a refusal ends it, and the
// user is told their last changes were not saved.
async function saveLeft(flow: Flow): Promise<void> {
  await chain;
  const key = docKey(flow);
  for (;;) {
    const known = confirmed.get(flow.id);
    if (known?.key === key) break;
    try {
      const result = await saveFlow({ ...flow, rev: Math.max(known?.rev ?? 0, flow.rev) });
      if (result.kind === 'saved') {
        confirm(result.flow, key);
        break;
      }
      const error = result.kind === 'conflict' ? 'it was changed in another window meanwhile' : result.error;
      return tell(flow.id, { name: flow.name, state: 'failed', error });
    } catch (error) {
      console.error(`[autosave] saving the flow ${flow.id} the user left failed; retrying:`, error);
      tell(flow.id, { name: flow.name, state: 'retrying' });
      await wait(RETRY);
    }
  }
  tell(flow.id, null);
}

// Leaving the canvas: its flow as it stands is saved on its own (see saveLeft), unless nothing is left to save.
export function leaveCanvas(): void {
  clearTimeout(timer);
  const flow = currentFlow();
  if (flow === null || (!dirty() && useCanvas.getState().saveStatus === 'saved')) return;
  const before = leaving.get(flow.id) ?? Promise.resolve();
  const saving = before.then(() => saveLeft(flow));
  leaving.set(flow.id, saving);
  void saving.then(() => leaving.get(flow.id) === saving && leaving.delete(flow.id));
}

// Resolves once the saves asked for so far are done: of flow `id` (a flow opened after leaving it sees its last
// save), or of every flow.
export function savesSettled(id?: string): Promise<unknown> {
  const left = id === undefined ? [...leaving.values()] : [leaving.get(id)];
  return Promise.all([chain, ...left]);
}

// Changes flow `id` on the server, for something that ends after the user left it (an upload): after its left
// save, so the two do not conflict. Failing, the user is told.
export async function changeLeftFlow(id: string, name: string, change: (flow: Flow) => Flow): Promise<void> {
  try {
    await savesSettled(id);
    const flow = await changeFlow(id, change);
    confirm(flow, docKey(flow));
  } catch (error) {
    leftFailed(id, name, error instanceof Error ? error.message : 'the server refused it');
  }
}

// Saves the flow a moment after each change to what is stored; not while a node is dragged, but once it is dropped.
// Selecting, measuring and moving the view do not save. Returns the unsubscribe.
export function watchCanvas(): () => void {
  return useCanvas.subscribe((state, previous) => {
    if (state.nodes === previous.nodes && state.edges === previous.edges && state.meta === previous.meta) return;
    // Another flow opened, or the server's answer: no edit of the user's.
    if (state.meta?.id !== previous.meta?.id) changed = false;
    if (state.meta?.id !== previous.meta?.id || state.savedKey !== previous.savedKey) return;
    if (docChanged(previous, state)) changed = true;
    if (!changed || dragging(state.nodes)) return;
    if (state.saveStatus === 'saved' || state.saveStatus === 'saving') state.setSaveStatus('saving');
    schedule(DEBOUNCE);
  });
}

// Saves the open flow as it changes (watchCanvas). On a conflict the server's copy wins; when the server cannot be
// reached, it retries. Leaving the page or the canvas saves at once; leaving the page asks first while a save is
// pending or failed.
export function useAutosave() {
  useEffect(() => {
    mounted = true;
    const unsubscribe = watchCanvas();
    const flush = () => {
      if (dirty()) void saveNow(true);
    };
    const onHidden = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (dirty() || useCanvas.getState().saveStatus !== 'saved' || leaving.size > 0) event.preventDefault();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      mounted = false;
      leaveCanvas();
      unsubscribe();
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, []);
}
