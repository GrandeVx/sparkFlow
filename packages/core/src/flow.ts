import { z } from 'zod';
import { assetPathSchema, assetSchema, mediaAssetSchema } from './assets';
import { idSchema, isoSchema } from './ids';
import { entrySnapshotSchema, librarySlots } from './library';
import { looksSchema } from './looks';
import { inputPort, nodeTypeIds } from './nodes';
import { studioRequestSchema } from './studio';
import { runFactsSchema, runTimingSchema } from './timing';

export { idSchema };
const pointSchema = z.object({ x: z.number(), y: z.number() });

export const refinedFromSchema = z.object({
  draftId: idSchema,
  resumeT: z.number().gt(0).lte(1),
  targetQuant: z.enum(['w4a8', 'int8', 'bf16']),
  steps: z.number().int().min(1),
});
export type RefinedFrom = z.infer<typeof refinedFromSchema>;

export const draftSessionSchema = z.object({
  id: idSchema,
  state: z.enum(['drafting', 'awaiting_approval', 'refining', 'expired']),
  draftQuant: z.enum(['w4a8', 'int8', 'bf16']),
  seed: z.number().int(),
  width: z.number().int(),
  height: z.number().int(),
  frames: z.number().int(),
  shiftVideo: z.number(),
  shiftAudio: z.number(),
  audio: z.enum(['generate', 'none']).default('generate'),
  prompt: z.string(),
  previewClipPath: assetPathSchema.optional(),
  latentBytes: z.number().int().nonnegative().default(0),
  createdAt: isoSchema,
  expiresAt: isoSchema,
});
export type DraftSession = z.infer<typeof draftSessionSchema>;

export const generationSchema = z.object({
  id: idSchema,
  createdAt: isoSchema,
  status: z.enum(['ok', 'error', 'cancelled']),
  // Exactly what was sent to Studio.
  request: studioRequestSchema,
  assets: z.array(assetSchema),
  error: z.string().optional(),
  // inputsHash() of what it was made from (inputs and params); absent on generations from before M2.
  inputsHash: z.string().optional(),
  // An LLM answer that stopped at the provider's length limit (finish_reason "length").
  truncated: z.literal(true).optional(),
  // What went otherwise than asked in a run that still made its result, in words (an engine's clip that keeps its own
  // audio because the original could not be put back).
  note: z.string().optional(),
  // How long it took and what it made (timing.ts); absent on generations from before they were recorded.
  timing: runTimingSchema.optional(),
  facts: runFactsSchema.optional(),
  // Provenance when this take was refined from a Tela draft latent checkpoint.
  refinedFrom: refinedFromSchema.optional(),
});
export type Generation = z.infer<typeof generationSchema>;

// For an LLM request (`target: "llm"`) `jobId` is ours: there is no Studio job.
export const pendingJobSchema = z.object({
  jobId: idSchema,
  request: studioRequestSchema,
  submittedAt: isoSchema,
  inputsHash: z.string().optional(),
  // The chain that started it, when one did.
  chain: idSchema.optional(),
  // A request with a `mix` whose Studio job is done: the export's path, whose sound our server is mixing.
  mixing: assetPathSchema.optional(),
  // The export's own timing, kept while the mix is made, so the generation counts both.
  exported: runTimingSchema.optional(),
});
export type PendingJob = z.infer<typeof pendingJobSchema>;

// Written before a job is posted; `title` (carrying `token`) finds the job in Studio's list if the post's answer is lost.
export const submittingSchema = z.object({
  token: idSchema,
  title: z.string(),
  request: studioRequestSchema,
  at: isoSchema,
  inputsHash: z.string().optional(),
  chain: idSchema.optional(),
});
export type Submitting = z.infer<typeof submittingSchema>;

export const flowNodeSchema = z.object({
  id: idSchema,
  type: z.enum(nodeTypeIds),
  name: z.string(),
  position: pointSchema,
  // A Text node's output; the prompt of a node that generates.
  prompt: z.string(),
  params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  generations: z.array(generationSchema),
  // The generation used as output; without one, the newest successful generation.
  selected: idSchema.optional(),
  pendingJob: pendingJobSchema.optional(),
  submitting: submittingSchema.optional(),
  // Active Tela Draft -> Refine latent session (runner-owned, preserved across client saves).
  draftSession: draftSessionSchema.optional(),
  // An Upload node's file.
  asset: mediaAssetSchema.optional(),
  // A Video node's looks (looks.ts), in the order they were added.
  looks: looksSchema.optional(),
  // A Character or Place node's copy of its library entry, so the flow runs as it was if the entry changes or goes.
  entry: entrySnapshotSchema.optional(),
});
export type FlowNode = z.infer<typeof flowNodeSchema>;

export const edgeSchema = z.object({
  id: idSchema,
  from: z.object({ node: idSchema }),
  to: z.object({ node: idSchema, port: z.string().min(1) }),
});
export type Edge = z.infer<typeof edgeSchema>;

// A "Run from here": the start node and every node downstream, in the order they run. Owned by the runner, kept in
// the flow file so it resumes after a restart; the last one stays when it ends, to show what ran and what was skipped.
// A step that is `running` was started at `at`: its result is the node's first generation recorded since.
export const chainStepSchema = z.object({
  node: idSchema,
  state: z.enum(['waiting', 'running', 'done', 'passed', 'failed', 'cancelled', 'skipped']),
  at: isoSchema.optional(),
  error: z.string().optional(),
});
export type ChainStep = z.infer<typeof chainStepSchema>;
export const chainSchema = z.object({
  id: idSchema,
  from: idSchema,
  status: z.enum(['running', 'done', 'failed', 'cancelled']),
  startedAt: isoSchema,
  endedAt: isoSchema.optional(),
  steps: z.array(chainStepSchema).min(1),
});
export type Chain = z.infer<typeof chainSchema>;

// Whether following edges from some node leads back to it.
function hasLoop(edges: readonly { from: { node: string }; to: { node: string } }[]): boolean {
  const done = new Set<string>();
  const visiting = new Set<string>();
  const visit = (id: string): boolean => {
    if (visiting.has(id)) return true;
    if (done.has(id)) return false;
    visiting.add(id);
    const looped = edges.some((edge) => edge.from.node === id && visit(edge.to.node));
    visiting.delete(id);
    done.add(id);
    return looped;
  };
  return edges.some((edge) => visit(edge.from.node));
}

export const flowSchema = z
  .object({
    schema: z.literal(1),
    id: idSchema,
    name: z.string(),
    updatedAt: isoSchema,
    // Counts saves by the client; a save naming an older rev is refused.
    rev: z.number().int().min(0),
    // The Studio version of the latest run.
    studioVersion: z.string().nullable(),
    viewport: z.object({ x: z.number(), y: z.number(), zoom: z.number().positive() }),
    nodes: z.array(flowNodeSchema),
    edges: z.array(edgeSchema),
    chain: chainSchema.optional(),
  })
  .superRefine((flow, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: 'custom', message });
    for (const node of flow.nodes) {
      const { entry } = node;
      if (entry === undefined) continue;
      if (entry.kind !== node.type) fail(`node ${node.id} is a ${node.type} node holding a ${entry.kind}`);
      else if (Object.keys(entry.pictures).some((slot) => !(librarySlots[entry.kind] as readonly string[]).includes(slot))) fail(`node ${node.id} holds pictures a ${entry.kind} does not have`);
      else if (entry.kind === 'place' && entry.voice !== undefined) fail(`node ${node.id} holds a place with a voice`);
    }
    const types = new Map(flow.nodes.map((node) => [node.id, node.type]));
    if (types.size !== flow.nodes.length) fail('node ids repeat');
    if (new Set(flow.edges.map((edge) => edge.id)).size !== flow.edges.length) fail('edge ids repeat');
    const seen = new Set<string>();
    for (const edge of flow.edges) {
      const type = types.get(edge.to.node);
      const port = type === undefined ? undefined : inputPort(type, edge.to.port);
      const into = `${edge.to.node}/${edge.to.port}`;
      if (!types.has(edge.from.node) || type === undefined) fail(`edge ${edge.id} names a node the flow does not have`);
      else if (port === undefined) fail(`edge ${edge.id} goes into ${into}, which a ${type} node does not have`);
      else if (edge.from.node === edge.to.node) fail(`edge ${edge.id} goes from a node into itself`);
      else if (seen.has(`${edge.from.node}>${into}`)) fail(`edge ${edge.id} repeats another edge`);
      else if (!port.multi && seen.has(into)) fail(`${into} takes one edge`);
      seen.add(`${edge.from.node}>${into}`).add(into);
    }
    // A self-edge is reported above.
    if (hasLoop(flow.edges.filter((edge) => edge.from.node !== edge.to.node))) fail('the edges form a loop');
  });
export type Flow = z.infer<typeof flowSchema>;

// A Text to Speech node's consent to clone a voice (`params.consent`, the clip's path) was given for that node by its
// user: a copy of the node does not inherit it.
export function withoutConsent<T>(params: Readonly<Record<string, T>>): Record<string, T> {
  return Object.fromEntries(Object.entries(params).filter(([key]) => key !== 'consent'));
}
