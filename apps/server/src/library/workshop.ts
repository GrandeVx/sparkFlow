import { h3ImageModel, librarySlots, type Edge, type Flow, type FlowNode, type LibraryEntry, type LibraryKind, type LibrarySlot } from '@spark-flow/core';
import type { FlowStore } from '../flows/store';
import { inFlight } from '../runner/results';
import type { Runner, RunnerResult } from '../runner/runner';

// A slot's pictures made so far (newest first), and its run: the Studio job while one runs, the last run's error.
export type SlotTakes = { running: boolean; job: string | null; error: string | null; pictures: string[] };

export type Workshop = {
  takes(id: string): Promise<Partial<Record<LibrarySlot, SlotTakes>>>;
  // Makes `count` candidates for the slot (several only for a picture made from words).
  generate(kind: LibraryKind, entry: LibraryEntry, slot: LibrarySlot, count: number): Promise<RunnerResult>;
  cancel(id: string, slot: LibrarySlot): Promise<RunnerResult>;
  // Drops an entry's pictures in the making, cancelling their jobs; the files stay in Studio.
  remove(id: string): Promise<void>;
};

// The fixed words around a description, after the user's best practice: a face close-up, then the outfit from the
// front and the back, plain and evenly lit so a video model reads them as the person and not as a scene.
export const framing = {
  face: 'Close-up portrait, head and shoulders only, centred, facing the camera, plain seamless backdrop, soft even light, photoreal.',
  front: 'Full body, standing, facing the camera, plain light grey background, same person, same clothes.',
  plate: 'Wide establishing still of the empty place, eye level.',
} as const;

// How a slot's picture is made, by an Image node (adapters/image.ts) in the entry's own flow of pictures: from words
// (a scout, square for a face, 16:9 for a plate), or as an edit of the picture `from` the entry has already. The back
// turns the camera on the front with Studio's Multiple Angles LoRA, so it shows the outfit the front shows rather
// than one made up again from the face.
type Recipe = { prompt: string; params: FlowNode['params']; from?: { slot: LibrarySlot; path: string | undefined; missing: string } };
function recipe(entry: LibraryEntry, slot: LibrarySlot, count: number): Recipe {
  const pictures: Partial<Record<LibrarySlot, string>> = entry.pictures;
  const said = (words: string) => [entry.description.trim(), words].filter((part) => part !== '').join(' ');
  // MiniMax H3 Image where Studio offers it, else Studio's first picture model (see paramValue).
  const scout = (size: string) => ({ image_model: h3ImageModel, size, count });
  switch (slot) {
    // The framing first: after a description that names shoes, MiniMax H3 Image drew the whole figure.
    case 'face':
      return { prompt: [framing.face, entry.description.trim()].filter((part) => part !== '').join(' '), params: scout('1024x1024') };
    case 'plate':
      return { prompt: said(framing.plate), params: scout('1344x768') };
    case 'front':
      return {
        prompt: [framing.front, entry.description.trim()].filter((part) => part !== '').join(' '),
        params: { image_model: 'qwen', size: 1024 },
        from: { slot: 'face', path: pictures.face, missing: 'Pick a face first: the front is made from it' },
      };
    case 'back':
      return {
        prompt: '',
        params: { image_model: 'qwen', size: 'source', angle: 'back' },
        from: { slot: 'front', path: pictures.front, missing: 'Pick a front picture first: the back is turned from it' },
      };
  }
}

// The flow with the slot's node set to `made`, and its source picture as an Upload node feeding it. A node still
// running is left as it is: the runner refuses its second run.
function withRecipe(flow: Flow, slot: LibrarySlot, made: Recipe, source: string | undefined): Flow {
  const at = (id: string) => flow.nodes.find((node) => node.id === id);
  const current = at(slot);
  if (current !== undefined && inFlight(current)) return flow;
  const sourceId = `${slot}-source`;
  const base = { position: { x: 0, y: 0 }, prompt: '', params: {}, generations: [] };
  const node: FlowNode = { ...base, ...current, id: slot, type: 'image', name: slot, prompt: made.prompt, params: made.params };
  const others = flow.nodes.filter((one) => one.id !== slot && one.id !== sourceId);
  const edges = flow.edges.filter((edge) => edge.to.node !== slot);
  if (source === undefined) return { ...flow, nodes: [...others, node], edges };
  const upload: FlowNode = { ...base, ...at(sourceId), id: sourceId, type: 'upload', name: sourceId, asset: { type: 'image', path: source } };
  const edge: Edge = { id: `${sourceId}-${slot}`, from: { node: sourceId }, to: { node: slot, port: 'images' } };
  return { ...flow, nodes: [...others, upload, node], edges: [...edges, edge] };
}

// An entry's flow of pictures in words, for the runner (studioActivity): "The character "Mara"".
export const entryNamed = (flow: Flow) => `The ${flow.nodes.some((node) => node.id === 'plate') ? 'place' : 'character'} "${flow.name}"`;

const refused = (error: string): RunnerResult => ({ status: 400, body: { error } });

// The library's pictures are made through the runner, in a flow of their own per entry (same id, kept apart from the
// user's flows in their own store), so each run has the runner's guarantees: a marker before the submit, re-attaching
// after a restart, and no job left running for a node that is gone.
export function createWorkshop(store: FlowStore, runner: Runner): Workshop {
  return {
    async takes(id) {
      const flow = await store.get(id);
      const slots = [...librarySlots.character, ...librarySlots.place];
      return Object.fromEntries(
        slots.flatMap((slot) => {
          const node = flow?.nodes.find((one) => one.id === slot);
          if (node === undefined) return [];
          const last = node.generations.at(-1);
          const pictures = node.generations
            .filter((generation) => generation.status === 'ok')
            .flatMap((generation) => generation.assets.flatMap((asset) => (asset.type === 'image' ? [asset.path] : [])))
            .toReversed();
          const error = last?.status === 'error' ? (last.error ?? 'The run failed') : null;
          return [[slot, { running: inFlight(node), job: node.pendingJob?.jobId ?? null, error, pictures }]];
        }),
      );
    },

    async generate(kind, entry, slot, count) {
      const slots: readonly string[] = librarySlots[kind];
      if (!slots.includes(slot)) return refused(`A ${kind} has no ${slot} picture`);
      const made = recipe(entry, slot, count);
      if (made.from !== undefined && made.from.path === undefined) return refused(made.from.missing);
      await store.create(entry.name, undefined, entry.id);
      await store.update(entry.id, (flow) => withRecipe({ ...flow, name: entry.name }, slot, made, made.from?.path));
      return runner.run(entry.id, slot);
    },

    cancel: (id, slot) => runner.cancel(id, slot),

    async remove(id) {
      const removed = await store.remove(id);
      if (removed !== null) await runner.release(removed.dropped);
    },
  };
}
