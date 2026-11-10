import { type Flow, type NodeType, type PortType } from '@spark-flow/core';
import { applyEdgeChanges, applyNodeChanges, type EdgeChange, type NodeChange, type XYPosition } from '@xyflow/react';
import { create } from 'zustand';
import { docKey, toCanvas, toFlow, type CanvasEdge, type CanvasNode, type FlowMeta, type NodeData } from '../flow/convert';
import { nodeCatalog } from './catalog';

type Snapshot = { nodes: CanvasNode[]; edges: CanvasEdge[] };
export type Upload = { progress: number; error?: string };
export type SaveStatus = 'saved' | 'saving' | 'offline';

type CanvasState = {
  meta: FlowMeta | null;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  past: Snapshot[];
  future: Snapshot[];
  // The docKey of the last flow the server confirmed.
  savedKey: string;
  saveStatus: SaveStatus;
  uploads: Record<string, Upload>;
  tool: 'select' | 'hand';

  load(flow: Flow): void;
  // A save went through: take the new rev and the runner's fields, keep local edits made meanwhile.
  saved(flow: Flow, key: string): void;
  setSaveStatus(status: SaveStatus): void;
  setTool(tool: CanvasState['tool']): void;
  setName(name: string): void;
  setViewport(viewport: FlowMeta['viewport']): void;
  onNodesChange(changes: NodeChange<CanvasNode>[]): void;
  onEdgesChange(changes: EdgeChange<CanvasEdge>[]): void;
  // Records the graph before an edit, for undo.
  checkpoint(): void;
  addNode(type: NodeType, position: XYPosition): string;
  addEdge(edge: { source: string; target: string; port: string; type: PortType }): void;
  updateNode(id: string, patch: Partial<NodeData>): void;
  removeNode(id: string): void;
  removeSelection(): void;
  duplicateSelection(): void;
  undo(): void;
  redo(): void;
  setUpload(id: string, upload: Upload | null): void;
};

const HISTORY = 100;
const graph = (state: CanvasState): Snapshot => ({ nodes: state.nodes, edges: state.edges });

// Undo restores the graph, not the runner's record: generations and pending jobs stay as the server last said.
function restore(snapshot: Snapshot, current: CanvasNode[]): Snapshot {
  const live = new Map(current.map((node) => [node.id, node.data]));
  const nodes = snapshot.nodes.map((node) => {
    const now = live.get(node.id);
    return now ? { ...node, data: { ...node.data, generations: now.generations, pendingJob: now.pendingJob } } : node;
  });
  return { nodes, edges: snapshot.edges };
}

export const useCanvas = create<CanvasState>()((set, get) => {
  // Every graph edit goes through here: it records the graph before the edit and clears redo.
  const edit = (change: (state: CanvasState) => Partial<CanvasState>) =>
    set((state) => ({ ...change(state), past: [...state.past, graph(state)].slice(-HISTORY), future: [] }));

  return {
    meta: null,
    nodes: [],
    edges: [],
    past: [],
    future: [],
    savedKey: '',
    saveStatus: 'saved',
    uploads: {},
    tool: 'select',

    load(flow) {
      set({ ...toCanvas(flow), past: [], future: [], savedKey: docKey(flow), saveStatus: 'saved' });
    },

    saved(flow, key) {
      const byId = new Map(flow.nodes.map((node) => [node.id, node]));
      set((state) => ({
        savedKey: key,
        meta: state.meta && { ...state.meta, rev: flow.rev, updatedAt: flow.updatedAt, studioVersion: flow.studioVersion },
        nodes: state.nodes.map((node) => {
          const server = byId.get(node.id);
          return server
            ? { ...node, data: { ...node.data, generations: server.generations, pendingJob: server.pendingJob } }
            : node;
        }),
      }));
    },

    setSaveStatus: (saveStatus) => set({ saveStatus }),
    setTool: (tool) => set({ tool }),
    setName: (name) => set((state) => ({ meta: state.meta && { ...state.meta, name } })),
    setViewport: (viewport) => set((state) => ({ meta: state.meta && { ...state.meta, viewport } })),

    // Removals never arrive here: the canvas leaves deleting to removeSelection.
    onNodesChange: (changes) => set((state) => ({ nodes: applyNodeChanges(changes, state.nodes) })),
    onEdgesChange: (changes) => set((state) => ({ edges: applyEdgeChanges(changes, state.edges) })),

    checkpoint: () => edit(() => ({})),

    addNode(type, position) {
      const id = crypto.randomUUID();
      const node: CanvasNode = {
        id,
        type,
        position,
        selected: true,
        data: { name: nodeCatalog[type].label, prompt: '', params: {}, generations: [] },
      };
      edit((state) => ({ nodes: [...state.nodes.map((one) => ({ ...one, selected: false })), node] }));
      return id;
    },

    addEdge({ source, target, port, type }) {
      const edge: CanvasEdge = {
        id: crypto.randomUUID(),
        source,
        sourceHandle: 'out',
        target,
        targetHandle: port,
        type: 'typed',
        data: { type },
      };
      edit((state) => ({ edges: [...state.edges, edge] }));
    },

    updateNode: (id, patch) =>
      set((state) => ({
        nodes: state.nodes.map((node) => (node.id === id ? { ...node, data: { ...node.data, ...patch } } : node)),
      })),

    removeNode: (id) =>
      edit((state) => ({
        nodes: state.nodes.filter((node) => node.id !== id),
        edges: state.edges.filter((edge) => edge.source !== id && edge.target !== id),
      })),

    removeSelection() {
      const { nodes, edges } = get();
      const gone = new Set(nodes.filter((node) => node.selected).map((node) => node.id));
      const keepEdge = (edge: CanvasEdge) => !edge.selected && !gone.has(edge.source) && !gone.has(edge.target);
      if (gone.size === 0 && edges.every(keepEdge)) return;
      edit((state) => ({ nodes: state.nodes.filter((node) => !gone.has(node.id)), edges: state.edges.filter(keepEdge) }));
    },

    duplicateSelection() {
      const picked = get().nodes.filter((node) => node.selected);
      if (picked.length === 0) return;
      // A copy starts with no runs: generations belong to the server.
      const copies: CanvasNode[] = picked.map((node) => ({
        id: crypto.randomUUID(),
        type: node.type,
        position: { x: node.position.x + 40, y: node.position.y + 40 },
        selected: true,
        data: { ...node.data, generations: [], pendingJob: undefined, selected: undefined },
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
