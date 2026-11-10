import { AudioLines } from 'lucide-react';
import { useCapabilities } from '../api/studio';
import { useCanvas } from '../canvas/store';
import type { NodeData } from '../flow/convert';

// Studio's own words about cloning (`licence` of /api/voice/state): the sentences about consent.
function consentNote(licence: unknown): string | null {
  if (typeof licence !== 'string') return null;
  const sentences = licence.split(/(?<=\.)\s+/).filter((sentence) => /consent/i.test(sentence));
  return sentences.length > 0 ? sentences.join(' ') : null;
}

// A Text to Speech node's voice: Studio's own, or the connected clip to clone, which needs the speaker's consent
// (Studio refuses the take without it) and may say what the clip says.
export function VoiceSection({ id, params }: { id: string; params: NodeData['params'] }) {
  const caps = useCapabilities();
  const updateNode = useCanvas((state) => state.updateNode);
  const voice = useCanvas((state) => {
    const edge = state.edges.find((one) => one.target === id && one.targetHandle === 'voice');
    return edge && (state.nodes.find((node) => node.id === edge.source)?.data.name ?? 'A clip');
  });
  const set = (key: string, value: string | boolean) => updateNode(id, { params: { ...params, [key]: value } });

  if (voice === undefined) {
    return (
      <p className="flex items-center gap-2 border-t border-line px-4 py-2 text-xs text-fg-subtle">
        <AudioLines className="size-3.5 shrink-0" strokeWidth={1.75} />
        Studio's own voice. Connect a clip of one speaker to clone their voice.
      </p>
    );
  }
  const note = consentNote(caps?.voice?.['licence']);
  const refText = params['ref_text'];
  return (
    <div className="flex flex-col gap-2 border-t border-line px-4 py-2.5 text-[13px]">
      <span className="flex items-center gap-2 font-medium text-fg">
        <span className="size-2 shrink-0 rounded-full bg-port-audio" />
        <span className="truncate">Voice: {voice}</span>
      </span>
      <label className="nodrag flex items-start gap-2 text-fg">
        <input
          type="checkbox"
          checked={params['consent'] === true}
          onChange={(event) => set('consent', event.target.checked)}
          className="mt-0.5 size-3.5 shrink-0 accent-fg"
        />
        <span>
          I have the speaker's consent to clone this voice
          {note && <span className="block text-xs text-fg-subtle">{note}</span>}
        </span>
      </label>
      <input
        aria-label="What the clip says"
        value={typeof refText === 'string' ? refText : ''}
        onChange={(event) => set('ref_text', event.target.value)}
        placeholder="What the clip says (optional: Studio writes it when left empty)"
        className="nodrag h-8 rounded-md bg-hover/50 px-2 text-[13px] text-fg outline-none placeholder:text-fg-subtle focus-visible:ring-2 focus-visible:ring-focus/60"
      />
    </div>
  );
}
