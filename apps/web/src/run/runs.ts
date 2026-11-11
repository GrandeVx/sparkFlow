import type { Generation } from '@spark-flow/core';
import { useEffect } from 'react';
import { create } from 'zustand';
import { deleteGeneration, findFlow, nodeAction, type NodeAction } from '../api/flows';
import { nextRequest, useCanvas } from '../canvas/store';
import { conflictCount, saveNow, type SaveOutcome } from '../flow/autosave';

type Runs = {
  // Nodes whose run or cancel request is in flight.
  starting: Record<string, boolean>;
  // The last refusal of a run or cancel request, per node, in plain words.
  errors: Record<string, string>;
  // The generation a node shows when the user stepped through its history.
  viewing: Record<string, string>;
  // The last read of the flow failed: keep reading, a run the server took may not be on the canvas yet.
  stale: boolean;
  // The server no longer has the open flow: reading it stops.
  gone: boolean;
  // The ended "Run from here" whose outcome the user closed.
  dismissedChain: string | null;
};

const fresh: Runs = { starting: {}, errors: {}, viewing: {}, stale: false, gone: false, dismissedChain: null };
export const useRuns = create<Runs>()(() => fresh);

// All of it is about the open flow: another flow starts afresh (a duplicate keeps the node ids).
useCanvas.subscribe((state, previous) => {
  if (state.meta?.id !== previous.meta?.id) useRuns.setState(fresh);
});
const isOpen = (flowId: string) => useCanvas.getState().meta?.id === flowId;

const without = <T,>(record: Record<string, T>, key: string): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([one]) => one !== key));
const setStarting = (id: string, on: boolean) =>
  useRuns.setState((state) => ({ starting: on ? { ...state.starting, [id]: true } : without(state.starting, id) }));
const setError = (id: string, error: string | null) =>
  useRuns.setState((state) => ({ errors: error === null ? without(state.errors, id) : { ...state.errors, [id]: error } }));

// Reads the stored flow and takes the runner's fields: new generations, pending and cleared jobs.
async function sync(): Promise<void> {
  const id = useCanvas.getState().meta?.id;
  if (id === undefined) return;
  const seq = nextRequest();
  try {
    const flow = await findFlow(id);
    if (!isOpen(id)) return;
    if (flow === null) {
      useRuns.setState({ stale: false, gone: true });
      useCanvas.getState().setSaveStatus('failed', 'This flow no longer exists on the server');
      return;
    }
    useCanvas.getState().synced(flow, seq);
    useRuns.setState({ stale: false });
  } catch (error) {
    console.error('[runs] reading the flow failed:', error);
    if (isOpen(id)) useRuns.setState({ stale: true });
  }
}

// Why a run does not start after a save that did not go through: the server runs the stored flow, so it would run
// something other than what is on screen.
const unsaved: Record<Exclude<SaveOutcome, 'saved'>, string> = {
  conflict: 'This flow was changed in another window, and that copy is now shown. Check it, then run again.',
  offline: 'The flow could not be saved, so the run would use an older copy. Try again once the server answers.',
  refused: 'The server refused to save this flow (see the save status at the top), so it cannot run.',
};

// Sends a run, a run from here or a cancel. `accepted` runs once the server took it. What it shows lands only while
// its flow is open: the next flow may have a node of the same id.
async function request(nodeId: string, action: NodeAction, accepted = () => {}): Promise<void> {
  const flowId = useCanvas.getState().meta?.id;
  if (flowId === undefined) return;
  const here = (show: () => void) => isOpen(flowId) && show();
  setError(nodeId, null);
  setStarting(nodeId, true);
  try {
    // A save already on its way when Run was pressed may meet a conflict: that replaced the canvas too.
    const before = conflictCount();
    const saved = action === 'cancel' ? 'saved' : await saveNow();
    if (saved !== 'saved') throw new Error(unsaved[saved]);
    if (conflictCount() !== before) throw new Error(unsaved.conflict);
    const refused = await nodeAction(flowId, nodeId, action);
    here(() => (refused === null ? accepted() : setError(nodeId, refused)));
  } catch (error) {
    here(() => setError(nodeId, error instanceof Error ? error.message : `The ${action} request failed`));
  } finally {
    await sync();
    here(() => setStarting(nodeId, false));
  }
}

// Once the server takes the run, its take is what the node shows and gives: the choice of output is cleared.
export function runNode(nodeId: string): Promise<void> {
  return request(nodeId, 'run', () => {
    useCanvas.getState().updateNode(nodeId, { selected: undefined });
    useRuns.setState((state) => ({ viewing: without(state.viewing, nodeId) }));
  });
}

// Runs the node and every node downstream of it, in order. The server clears their output choices as it goes.
export function runFrom(nodeId: string): Promise<void> {
  return request(nodeId, 'run-from', () => useRuns.setState({ viewing: {} }));
}

// Cancels the node's run; on a node of a running "Run from here", the whole chain.
export const cancelNode = (nodeId: string) => request(nodeId, 'cancel');

// Deletes one of the node's generations on the server, then shows the flow without it.
export async function deleteTake(nodeId: string, generationId: string): Promise<void> {
  const flowId = useCanvas.getState().meta?.id;
  if (flowId === undefined) return;
  const seq = nextRequest();
  try {
    const flow = await deleteGeneration(flowId, nodeId, generationId);
    if (!isOpen(flowId)) return;
    const { nodes, updateNode, synced } = useCanvas.getState();
    if (nodes.find((node) => node.id === nodeId)?.data.selected === generationId) updateNode(nodeId, { selected: undefined });
    synced(flow, seq);
    useRuns.setState((state) => ({ viewing: state.viewing[nodeId] === generationId ? without(state.viewing, nodeId) : state.viewing }));
  } catch (error) {
    if (isOpen(flowId)) setError(nodeId, error instanceof Error ? error.message : 'Deleting the generation failed');
  }
}
export const dismissError = (nodeId: string) => setError(nodeId, null);

// Shows `generation` in the node; a successful one also becomes its output.
export function viewGeneration(nodeId: string, generation: Generation): void {
  useRuns.setState((state) => ({ viewing: { ...state.viewing, [nodeId]: generation.id } }));
  if (generation.status === 'ok') useCanvas.getState().updateNode(nodeId, { selected: generation.id });
}

const POLL = 1500;

// While a node runs, reads the flow every POLL ms, so a finished job's generation appears. A reload re-attaches
// the same way: the loaded flow still carries the job.
export function useRunSync() {
  const running = useCanvas(
    (state) => state.meta?.chain?.status === 'running' || state.nodes.some((node) => node.data.pendingJob || node.data.submitting),
  );
  const starting = useRuns((state) => Object.keys(state.starting).length > 0);
  const stale = useRuns((state) => state.stale);
  const gone = useRuns((state) => state.gone);
  const active = (running || starting || stale) && !gone;
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => void sync(), POLL);
    return () => clearInterval(timer);
  }, [active]);
}
