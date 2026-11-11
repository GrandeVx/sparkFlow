import type { Flow } from './flow';
import type { Capabilities } from './studio';
import { resolveInputs } from './inputs';
import { runInputs } from './mentions';
import { declareReferences, libraryWords } from './references';
import { joined, promptOf } from './adapters/shared';

// The body of Studio's `POST /api/compose` for a Video node whose reference pictures come from Character and Place
// nodes (references.ts), so the prompt is Studio's own structured one (app/server.py compose_references()):
// `references` is the number of subjects, as Slate sends it. The node's prompt, with its mentions written out and
// after any places, is the scene. Reference videos are motion references and reference audio a subject's voice
// (a Character node's voice speaks for its subject), in Studio's default words. Null when nothing is declared.
export type ComposeBody = { references: number; fields: Record<string, string | boolean | string[]> };

export function composeBody(flow: Flow, nodeId: string, caps?: Capabilities): ComposeBody | null {
  const { node, inputs } = runInputs(flow, nodeId, caps);
  if (node?.type !== 'video') return null;
  const { edges } = resolveInputs(flow, nodeId);
  const declared = declareReferences(edges);
  if (declared === null) return null;
  const videos = inputs['refVideos']?.length ?? 0;
  // A character's voice: the subject whose refs edge comes from the same node.
  const voiceOf = (from: string) => {
    const subject = edges.find((edge) => edge.port === 'refs' && edge.from.id === from && edge.from.type === 'character');
    const label = subject === undefined ? undefined : declared.labels[subject.id];
    const name = edges.find((edge) => edge.from.id === from)?.from.entry?.name;
    const who = label ?? (name === undefined ? undefined : libraryWords(name));
    return who === undefined || who === '' ? '' : `the voice timbre reference for ${who}'s voice`;
  };
  const notes = edges.filter((edge) => edge.port === 'refAudios').flatMap((edge) => edge.assets.map(() => voiceOf(edge.from.id)));
  return {
    references: declared.subjects.length,
    fields: {
      // A mention chip leaves a double space behind it.
      scene: joined([...declared.places, promptOf(node, inputs)]).replace(/[ \t]{2,}/g, ' '),
      subjects: declared.subjects,
      ...(declared.definitions.length > 0 ? { definitions: declared.definitions } : {}),
      ...(videos > 0 ? { video_subjects: Array.from({ length: videos }, () => '') } : {}),
      ...(videos > 0 && node.params['reference_video_sound'] === true ? { video_sound: true } : {}),
      ...(notes.length > 0 ? { audio_notes: notes } : {}),
    },
  };
}
