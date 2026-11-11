import { nodeOptions } from '../options';
import { defined, pathsOf, promptOf, sampled, seedOf, settle, type Adapter } from './shared';

// A voice take (app/voice.py checked(), `POST /api/voice/takes`): the text, a seed and Fish's sampling settings
// where the node sets them. A connected voice is cloned, which Studio refuses without `consent: true`, the user's
// statement that the speaker agreed. The node's `consent` param holds the path of the clip the user confirmed, so a
// consent never carries over to another clip (a `true` from before counts as none). A clip from a Character node
// carries the consent given in the library for that very clip (its asset's `consent`), which counts as well. Studio also wants the clip to be
// `reference_seconds` long, and `ref_text` (what the clip says) unless it can transcribe the clip itself, both of
// which only Studio can check.
export const ttsAdapter: Adapter = (node, inputs, caps) => {
  const { voice } = caps;
  const text = promptOf(node, inputs, 'text');
  const [reference] = pathsOf(inputs, 'voice');
  const [clip] = inputs['voice'] ?? [];
  const consented = reference !== undefined && (node.params['consent'] === reference || (clip?.type === 'audio' && clip.consent === true));
  const { ranges, chars } = nodeOptions('tts', caps);
  const limit = chars['text'];
  const refText = node.params['ref_text'];
  const errors = [
    ...(voice === undefined
      ? ['Studio did not say whether it can speak']
      : voice.available
        ? []
        : [voice.why || 'Text to speech is not available in Studio']),
    ...(text === '' ? ['Write the text or connect a Text node'] : []),
    ...(limit !== undefined && text.length > limit ? [`At most ${limit} characters in one take`] : []),
    ...(reference !== undefined && !consented ? ['Confirm you may use this voice'] : []),
  ];
  return settle({ seed: seedOf(node), ...sampled(node, ranges) }, errors, ({ seed, ...sampling }) => ({
    kind: 'voice',
    target: 'voice',
    params: {
      text,
      seed,
      ...defined(sampling),
      ...(reference === undefined
        ? {}
        : {
            ref_audio: reference,
            consent: true,
            ...(typeof refText === 'string' && refText.trim() !== '' ? { ref_text: refText.trim() } : {}),
          }),
    },
  }));
};
