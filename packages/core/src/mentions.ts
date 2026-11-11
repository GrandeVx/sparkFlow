import type { Flow, FlowNode } from './flow';
import { resolveInputs, type InputProblem, type ResolvedEdge, type ResolvedInputs } from './inputs';
import { inputPort, promptPort, type NodeType } from './nodes';
import { h3ImageModel, nodeOptions, paramValue } from './options';
import type { Capabilities } from './studio';
import { declareReferences } from './references';

// A prompt refers to an incoming edge as `{{edge:<edgeId>}}`.
const mentionPattern = /\{\{edge:([A-Za-z0-9_-]{1,64})\}\}/g;
export const mentionToken = (edgeId: string) => `{{edge:${edgeId}}}`;

// How Studio's models are told about the media of a port, numbered from 1 in edge order, where they have a name.
// A video's references (app/server.py references() and compose_references()): `<Picture N>` for the reference
// pictures, `<Video N>` for the reference videos and `<Audio N>` for the sounds, where with `reference_video_sound`
// each reference video's own sound is a reference too and is numbered first (<Audio 1> is <Video 1>'s sound), then the
// audio clips. An edit (app/picture_edit.py): Qwen knows its pictures as image 1 (the edited one), image 2, ...
// When Character or Place nodes give a video's reference pictures, those are numbered as references.ts declares them:
// a Character node is its `<Subject N>`. Any other port's media are called by the upstream node's name.
type Namer = (index: number, edges: readonly ResolvedEdge[], node: FlowNode, caps: Capabilities | undefined) => string;
const namers: Partial<Record<NodeType, Record<string, Namer>>> = {
  video: {
    refs: (i) => `<Picture ${i}>`,
    refVideos: (i) => `<Video ${i}>`,
    refAudios: (i, edges, node) => {
      const videos = edges.filter((edge) => edge.port === 'refVideos').flatMap((edge) => edge.assets).length;
      return `<Audio ${i + (node.params['reference_video_sound'] === true ? videos : 0)}>`;
    },
  },
  // MiniMax H3 Image knows them as `<Picture N>` (Studio's note on it in /api/edit/state), when the edit runs it: a node
  // whose model Studio does not offer for edits falls back (paramValue), and without Studio's capabilities it is Qwen.
  image: {
    images: (i, _, node, caps) => {
      const spec = caps === undefined ? undefined : nodeOptions('image', caps, true, node.params).params['image_model'];
      return paramValue(node.params, 'image_model', spec) === h3ImageModel ? `<Picture ${i}>` : `image ${i}`;
    },
  },
};

// What a mention of `edge` reads as in the prompt.
function mentionText(edge: ResolvedEdge, edges: readonly ResolvedEdge[], node: FlowNode, caps: Capabilities | undefined): string {
  const texts = edge.assets.flatMap((asset) => (asset.type === 'text' ? [asset.text.trim()] : []));
  if (texts.length > 0) return texts.join('\n\n');
  const declared = node.type === 'video' && edge.port === 'refs' ? declareReferences(edges)?.labels[edge.id] : undefined;
  if (declared) return declared;
  const namer = namers[node.type]?.[edge.port];
  if (namer === undefined) return edge.from.name;
  const before = edges
    .slice(0, edges.indexOf(edge))
    .filter((one) => one.port === edge.port)
    .flatMap((one) => one.assets).length;
  return edge.assets.map((_, i) => namer(before + i + 1, edges, node, caps)).join(' and ') || edge.from.name;
}

export type Mentions = { prompt: string; mentioned: string[]; problems: InputProblem[] };

// The node's prompt with each mention written out: a text input as its text, a picture, video or sound as the name
// Studio gives it (see namers) or its node's name. A mention of an edge the node no longer has is a problem.
export function resolveMentions(node: FlowNode, edges: readonly ResolvedEdge[], caps?: Capabilities): Mentions {
  const mentioned = new Set<string>();
  const dangling = new Set<string>();
  const prompt = node.prompt.replace(mentionPattern, (token, id: string) => {
    const edge = edges.find((one) => one.id === id);
    if (edge === undefined) {
      dangling.add(id);
      return token;
    }
    mentioned.add(id);
    return mentionText(edge, edges, node, caps);
  });
  return {
    prompt,
    mentioned: [...mentioned],
    problems: [...dangling].map(() => ({
      port: promptPort[node.type] ?? '',
      node: node.id,
      reason: `${node.name}'s prompt mentions a connection that no longer exists`,
    })),
  };
}

// What a run of `nodeId` is built from: the node with its mentions written out, and its inputs, where text that the
// prompt mentions is used there only: it is not also put before the prompt, nor sent through its own port (an LLM's
// context, a song's lyrics). Mentioned pictures, videos and sounds still go through their ports: the mention names them.
// A video's reference pictures from Character and Place nodes go in the order references.ts declares them.
export function runInputs(
  flow: Flow,
  nodeId: string,
  caps?: Capabilities,
): { node: FlowNode | undefined; inputs: ResolvedInputs; problems: InputProblem[] } {
  const node = flow.nodes.find((one) => one.id === nodeId);
  const resolved = resolveInputs(flow, nodeId);
  if (node === undefined) return { node, inputs: resolved.inputs, problems: resolved.problems };
  const mentions = resolveMentions(node, resolved.edges, caps);
  const used = resolved.edges.filter(
    (edge) => !(mentions.mentioned.includes(edge.id) && inputPort(node.type, edge.port)?.type === 'text'),
  );
  const declared = node.type === 'video' ? declareReferences(resolved.edges) : null;
  return {
    node: { ...node, prompt: mentions.prompt },
    inputs: Object.fromEntries(
      Object.keys(resolved.inputs).map((port) => [
        port,
        port === 'refs' && declared !== null
          ? declared.pictures.map((path) => ({ type: 'image' as const, path }))
          : used.filter((edge) => edge.port === port).flatMap((edge) => edge.assets),
      ]),
    ),
    problems: [...resolved.problems, ...mentions.problems],
  };
}
