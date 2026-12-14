import { TELA_IMAGE_ENGINE, TELA_VIDEO_ENGINE, type Flow, type FrameAt, type NodeType, type PortType, type TrimMedia } from '@spark-flow/core';
import { applyEdgeChanges, applyNodeChanges, type EdgeChange, type NodeChange, type XYPosition } from '@xyflow/react';
import { create } from 'zustand';
import { docKey, outputHandle, toCanvas, toFlow, type CanvasEdge, type CanvasNode, type FlowMeta, type NodeData } from '../flow/convert';
import { withoutConsent } from '../nodes/consent';
import { nodeCatalog } from './catalog';
import { newId } from '../ui/ids';

type Snapshot = { nodes: CanvasNode[]; edges: CanvasEdge[] };
export type Upload = { progress: number; error?: string };
// `offline`: the server did not answer, saving retries. `failed`: the server refused the save (see saveError).
export type SaveStatus = 'saved' | 'saving' | 'offline' | 'failed';

type CanvasState = {
  meta: FlowMeta | null;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  past: Snapshot[];
  future: Snapshot[];
  // The docKey of the last flow the server confirmed.
  savedKey: string;
  saveStatus: SaveStatus;
  // Why the server refused the last save, in plain words; null unless saveStatus is `failed`.
  saveError: string | null;
  uploads: Record<string, Upload>;
  tool: 'select' | 'hand';
  // The sequence number (see `nextRequest`) of the server answer whose runner fields are shown.
  runnerSeq: number;

  // `seq`: the sequence number of the request that brought `flow`; 0 for the first load. Loading another flow drops
  // the per-flow state of the last (uploads here; deletion.ts and run/runs.ts reset theirs on the same change).
  load(flow: Flow, seq?: number): void;
  // A save went through: take the new rev, and the runner's fields unless a newer answer brought them already;
  // keep local edits made meanwhile. Ignored when `flow` is not the open one.
  saved(flow: Flow, key: string, seq: number): void;
  // The server's copy, read while nodes run: take only the runner's fields, unless a newer answer brought them.
  synced(flow: Flow, seq: number): void;
  setSaveStatus(status: SaveStatus, error?: string): void;
  setTool(tool: CanvasState['tool']): void;
  setName(name: string): void;
  onNodesChange(changes: NodeChange<CanvasNode>[]): void;
  onEdgesChange(changes: EdgeChange<CanvasEdge>[]): void;
  // Records the graph before an edit, for undo.
  checkpoint(): void;
  addNode(type: NodeType, position: XYPosition): string;
  addEdge(edge: { source: string; target: string; port: string; type: PortType }): void;
  // A Frame node to the right of `source`, taking its clip's still at `at`, connected and selected, as one undo step.
  addFrame(source: string, at: FrameAt): string;
  // A Trim node to the right of `source`, cutting the whole of its clip or sound, connected and selected, as one undo
  // step; it does not run.
  addTrim(source: string, media: TrimMedia): string;
  updateNode(id: string, patch: Partial<NodeData>): void;
  // `forget`: also drop them from undo history, for nodes whose runs the server deletes with them: undo would
  // bring back a node the server no longer has.
  removeNodes(ids: readonly string[], forget: boolean): void;
  // Removes the selected nodes and edges, as one undo step.
  removeSelection(): void;
  // Removes the edges `ids`, as one undo step.
  removeEdges(ids: readonly string[]): void;
  duplicateSelection(): void;
  // Copies of the nodes `ids`, selected, beside them.
  duplicateNodes(ids: readonly string[]): void;
  undo(): void;
  redo(): void;
  setUpload(id: string, upload: Upload | null): void;
};

const HISTORY = 100;
const graph = (state: CanvasState): Snapshot => ({ nodes: state.nodes, edges: state.edges });

type RunnerFields = Pick<NodeData, 'generations' | 'pendingJob' | 'submitting' | 'draftSession' | 'selected'>;

// Whether two copies of a node's runner fields say the same: generations are only ever added, never changed.
const sameRuns = (a: RunnerFields, b: RunnerFields) =>
  a.pendingJob?.jobId === b.pendingJob?.jobId &&
  a.submitting?.token === b.submitting?.token &&
  a.draftSession?.id === b.draftSession?.id &&
  a.draftSession?.state === b.draftSession?.state &&
  a.draftSession?.latentBytes === b.draftSession?.latentBytes &&
  a.generations.length === b.generations.length &&
  a.generations.every((one, index) => one.id === b.generations[index]?.id && one.status === b.generations[index]?.status);

// `nodes` with the runner's fields of `from`, for the nodes it has: the server owns them. For the nodes of
// `chained`, `selected` too: a "Run from here" clears it so each step gives its new take. Nodes whose runs did not
// change stay the same objects, so a read while something runs does not re-render every node.
function withRunnerFields(nodes: CanvasNode[], from: ReadonlyMap<string, RunnerFields>, chained: ReadonlySet<string> = new Set()): CanvasNode[] {
  const next = nodes.map((node) => {
    const runner = from.get(node.id);
    if (runner === undefined) return node;
    const select = chained.has(node.id) && node.data.selected !== runner.selected;
    if (sameRuns(node.data, runner) && !select) return node;
    const { generations, pendingJob, submitting, draftSession } = runner;
    return { ...node, data: { ...node.data, generations, pendingJob, submitting, draftSession, ...(select ? { selected: runner.selected } : {}) } };
  });
  return next.every((node, index) => node === nodes[index]) ? nodes : next;
}

// The nodes whose `selected` the server's copy decides: those of a chain that runs, or that changed since the one
// shown (it may have started and ended between two reads).
function chainedNodes(flow: Flow, shown: FlowMeta['chain']): Set<string> {
  const { chain } = flow;
  const news = chain !== undefined && (chain.status === 'running' || chain.id !== shown?.id || chain.status !== shown.status);
  return new Set(news ? chain.steps.map((step) => step.node) : []);
}
const byId = (nodes: Flow['nodes']) => new Map(nodes.map((node) => [node.id, node]));
const dataById = (nodes: readonly CanvasNode[]) => new Map(nodes.map((node) => [node.id, node.data]));

// Saves and reads of the flow can answer out of order: each takes a number when it is sent, and an answer older
// than the one shown cannot bring back older runner fields (a cleared job, a missing generation).
let requests = 0;
export const nextRequest = () => ++requests;

// Undo and redo change the graph only: which nodes there are, where, and the edges. A node still on the canvas
// keeps what it holds now (prompt, params, name, file, chosen output, runs); edits to those have no undo step.
function restore(snapshot: Snapshot, current: readonly CanvasNode[]): Snapshot {
  const now = dataById(current);
  const nodes = snapshot.nodes.map((node) => {
    const data = now.get(node.id);
    return data ? { ...node, data } : node;
  });
  return { nodes, edges: snapshot.edges };
}

// A Trim node gives what it is connected to (core's outputTypes): an edge of `type` into or out of one sets it.
function withTrimMedia(nodes: CanvasNode[], ends: readonly string[], type: PortType): CanvasNode[] {
  return nodes.map((node) =>
    node.type === 'trim' && ends.includes(node.id) && node.data.params['media'] !== type ? { ...node, data: { ...node.data, params: { ...node.data.params, media: type } } } : node,
  );
}

// `snapshot` without the nodes `gone` and their edges.
function without(snapshot: Snapshot, gone: ReadonlySet<string>): Snapshot {
  return {
    nodes: snapshot.nodes.filter((node) => !gone.has(node.id)),
    edges: snapshot.edges.filter((edge) => !gone.has(edge.source) && !gone.has(edge.target)),
  };
}

export const useCanvas = create<CanvasState>()((set, get) => {
  // Every graph edit goes through here: it records the graph before the edit and clears redo.
  const edit = (change: (state: CanvasState) => Partial<CanvasState>) =>
    set((state) => ({ ...change(state), past: [...state.past, graph(state)].slice(-HISTORY), future: [] }));

  // A node of `type` with `params` to the right of `source`, fed by it into its port `port`, selected.
  const beside = (source: string, type: NodeType, params: NodeData['params'], port: PortType) => {
    const from = get().nodes.find((node) => node.id === source);
    const id = newId();
    const x = (from?.position.x ?? 0) + (from?.measured?.width ?? (from?.type ? nodeCatalog[from.type].width : 0)) + 120;
    const node: CanvasNode = {
      id,
      type,
      position: { x, y: from?.position.y ?? 0 },
      selected: true,
      data: { name: nodeCatalog[type].label, prompt: '', params, generations: [] },
    };
    const edge: CanvasEdge = {
      id: newId(),
      source,
      sourceHandle: outputHandle(from?.type, port),
      target: id,
      targetHandle: port,
      type: 'typed',
      data: { type: port },
    };
    edit((state) => ({ nodes: [...state.nodes.map((one) => ({ ...one, selected: false })), node], edges: [...state.edges, edge] }));
    return id;
  };

  return {
    meta: null,
    nodes: [],
    edges: [],
    past: [],
    future: [],
    savedKey: '',
    saveStatus: 'saved',
    saveError: null,
    uploads: {},
    tool: 'select',
    runnerSeq: 0,

    load(flow, seq = 0) {
      set((state) => {
        const canvas = toCanvas(flow);
        // The flow wins, but runner fields older than the ones shown do not come back with it.
        const older = seq !== 0 && seq <= state.runnerSeq;
        // Another flow: what this page held for the last one (uploads in progress) does not carry over.
        const other = flow.id !== state.meta?.id;
        return {
          ...canvas,
          ...(other ? { uploads: {}, tool: 'select' as const } : {}),
          nodes: older ? withRunnerFields(canvas.nodes, dataById(state.nodes)) : canvas.nodes,
          past: [],
          future: [],
          savedKey: docKey(flow),
          saveStatus: 'saved',
          saveError: null,
          runnerSeq: Math.max(state.runnerSeq, seq),
        };
      });
    },

    saved(flow, key, seq) {
      set((state) => {
        // A late answer for a flow no longer open.
        if (state.meta?.id !== flow.id) return {};
        const newer = seq > state.runnerSeq;
        return {
          savedKey: key,
          // Only saves change rev, and they run one at a time: this one's rev is always the newest.
          meta: state.meta && {
            ...state.meta,
            rev: flow.rev,
            updatedAt: flow.updatedAt,
            studioVersion: flow.studioVersion,
            ...(newer ? { chain: flow.chain } : {}),
          },
          ...(newer ? { nodes: withRunnerFields(state.nodes, byId(flow.nodes), chainedNodes(flow, state.meta?.chain)), runnerSeq: seq } : {}),
        };
      });
    },

    synced(flow, seq) {
      set((state) =>
        state.meta?.id === flow.id && seq > state.runnerSeq
          ? {
              meta: { ...state.meta, studioVersion: flow.studioVersion, chain: flow.chain },
              nodes: withRunnerFields(state.nodes, byId(flow.nodes), chainedNodes(flow, state.meta.chain)),
              runnerSeq: seq,
            }
          : {},
      );
    },

    setSaveStatus: (saveStatus, error) => set({ saveStatus, saveError: error ?? null }),
    setTool: (tool) => set({ tool }),
    setName: (name) => set((state) => ({ meta: state.meta && { ...state.meta, name } })),

    // Removals never arrive here: the canvas leaves deleting to removeSelection.
    onNodesChange: (changes) => set((state) => ({ nodes: applyNodeChanges(changes, state.nodes) })),
    onEdgesChange: (changes) => set((state) => ({ edges: applyEdgeChanges(changes, state.edges) })),

    checkpoint: () => edit(() => ({})),

    addNode(type, position) {
      const id = newId();
      const params: NodeData['params'] =
        type === 'video'
          ? { quality: TELA_VIDEO_ENGINE, tela_mode: 'draft', tela_quant: 'w4a8' }
          : type === 'image'
            ? { image_model: TELA_IMAGE_ENGINE, tela_quant: 'w4a8' }
            : {};
      const node: CanvasNode = {
        id,
        type,
        position,
        selected: true,
        data: { name: nodeCatalog[type].label, prompt: '', params, generations: [] },
      };
      edit((state) => ({ nodes: [...state.nodes.map((one) => ({ ...one, selected: false })), node] }));
      return id;
    },

    addEdge({ source, target, port, type }) {
      const edge: CanvasEdge = {
        id: newId(),
        source,
        sourceHandle: outputHandle(get().nodes.find((node) => node.id === source)?.type, type),
        target,
        targetHandle: port,
        type: 'typed',
        data: { type },
      };
      edit((state) => ({ nodes: withTrimMedia(state.nodes, [source, target], type), edges: [...state.edges, edge] }));
    },

    addFrame: (source, at) => beside(source, 'frame', { at }, 'video'),
    addTrim: (source, media) => beside(source, 'trim', { media, from: 'start', to: 'end' }, media),

    updateNode: (id, patch) =>
      set((state) => ({
        nodes: state.nodes.map((node) => (node.id === id ? { ...node, data: { ...node.data, ...patch } } : node)),
      })),

    removeNodes(ids, forget) {
      const gone = new Set(ids);
      if (!forget) return edit((state) => without(graph(state), gone));
      set((state) => ({
        ...without(graph(state), gone),
        past: state.past.map((snapshot) => without(snapshot, gone)),
        future: state.future.map((snapshot) => without(snapshot, gone)),
      }));
    },

    removeSelection() {
      const { nodes, edges } = get();
      const gone = new Set(nodes.filter((node) => node.selected).map((node) => node.id));
      const keepEdge = (edge: CanvasEdge) => !edge.selected && !gone.has(edge.source) && !gone.has(edge.target);
      if (gone.size === 0 && edges.every(keepEdge)) return;
      edit((state) => ({ nodes: state.nodes.filter((node) => !gone.has(node.id)), edges: state.edges.filter(keepEdge) }));
    },

    removeEdges(ids) {
      if (!get().edges.some((edge) => ids.includes(edge.id))) return;
      edit((state) => ({ edges: state.edges.filter((edge) => !ids.includes(edge.id)) }));
    },

    duplicateSelection: () => get().duplicateNodes(get().nodes.flatMap((node) => (node.selected ? [node.id] : []))),

    duplicateNodes(ids) {
      const picked = get().nodes.filter((node) => ids.includes(node.id));
      if (picked.length === 0) return;
      // A copy starts with no runs (generations belong to the server) and no consent to clone a voice.
      const copies: CanvasNode[] = picked.map((node) => ({
        id: newId(),
        type: node.type,
        position: { x: node.position.x + 40, y: node.position.y + 40 },
        selected: true,
        data: { ...node.data, params: withoutConsent(node.data.params), generations: [], pendingJob: undefined, submitting: undefined, selected: undefined },
      }));
      edit((state) => ({ nodes: [...state.nodes.map((node) => ({ ...node, selected: false })), ...copies] }));
    },

    undo: () =>
      set((state) => {
        const previous = state.past.at(-1);
        if (!previous) return {};
        return { ...restore(previous, state.nodes), past: state.past.slice(0, -1), future: [graph(state), ...state.future] };
      }),

    redo: () =>
      set((state) => {
        const [next, ...rest] = state.future;
        if (!next) return {};
        return { ...restore(next, state.nodes), past: [...state.past, graph(state)], future: rest };
      }),

    setUpload: (id, upload) =>
      set((state) => ({
        uploads: upload
          ? { ...state.uploads, [id]: upload }
          : Object.fromEntries(Object.entries(state.uploads).filter(([key]) => key !== id)),
      })),
  };
});

// The flow as it stands, in core's shape.
export function currentFlow(): Flow | null {
  const { meta, nodes, edges } = useCanvas.getState();
  return meta && toFlow(meta, nodes, edges);
}
