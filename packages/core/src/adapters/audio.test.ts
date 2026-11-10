import { describe, expect, it } from 'vitest';
import { caps, node } from '../fixtures';
import type { FlowNode } from '../flow';
import { nodeOptions } from '../options';
import { capabilitiesSchema } from '../studio';
import { buildRequest } from './index';

const tts = (extra: Partial<FlowNode> = {}) => node('s', 'tts', { prompt: 'Hello there.', params: { seed: 7 }, ...extra });
const music = (extra: Partial<FlowNode> = {}) => node('m', 'music', { prompt: 'slow jazz, piano', params: { seed: 7 }, ...extra });
const errorsOf = (built: ReturnType<typeof buildRequest>) => (built.ok ? [] : built.errors);
const paramsOf = (built: ReturnType<typeof buildRequest>) => (built.ok ? built.request.params : null);
const said = (text: string) => [{ type: 'text' as const, text }];
const clip = [{ type: 'audio' as const, path: 'uploads/me.wav' }];

describe('tts adapter', () => {
  it('makes a voice take of the text, connected text first, sent to the voice route', () => {
    expect(buildRequest(tts(), {}, caps)).toEqual({
      ok: true,
      request: { kind: 'voice', target: 'voice', params: { text: 'Hello there.', seed: 7 } },
    });
    expect(paramsOf(buildRequest(tts(), { text: said('First.') }, caps))).toMatchObject({ text: 'First.\n\nHello there.' });
  });

  it("sends Fish's sampling settings the node sets, within Studio's ranges", () => {
    const built = buildRequest(tts({ params: { seed: 7, temperature: 0.7, top_k: '40' } }), {}, caps);
    expect(paramsOf(built)).toEqual({ text: 'Hello there.', seed: 7, temperature: 0.7, top_k: 40 });
    expect(errorsOf(buildRequest(tts({ params: { seed: 7, top_p: 1.5, top_k: 2.5 } }), {}, caps))).toEqual([
      'top_p is a number from 0.1 to 1',
      'top_k is a whole number from 1 to 200',
    ]);
  });

  it('clones a connected voice only with consent to that very clip, and sends what the clip says', () => {
    const refused = ['Confirm you may use this voice'];
    expect(errorsOf(buildRequest(tts(), { voice: clip }, caps))).toEqual(refused);
    // A consent from before M2's contract, and one given for another clip, are none.
    expect(errorsOf(buildRequest(tts({ params: { seed: 7, consent: true } }), { voice: clip }, caps))).toEqual(refused);
    expect(errorsOf(buildRequest(tts({ params: { seed: 7, consent: 'uploads/other.wav' } }), { voice: clip }, caps))).toEqual(refused);
    const built = buildRequest(tts({ params: { seed: 7, consent: 'uploads/me.wav', ref_text: ' Hi, it is me. ' } }), { voice: clip }, caps);
    expect(paramsOf(built)).toEqual({ text: 'Hello there.', seed: 7, ref_audio: 'uploads/me.wav', consent: true, ref_text: 'Hi, it is me.' });
  });

  it("refuses no text, text over Studio's limit, and a Studio that cannot speak", () => {
    expect(errorsOf(buildRequest(tts({ prompt: ' ' }), {}, caps))).toEqual(['Write the text or connect a Text node']);
    expect(errorsOf(buildRequest(tts({ prompt: 'a'.repeat(6001) }), {}, caps))).toEqual(['At most 6000 characters in one take']);
    const mute = capabilitiesSchema.parse({ ...caps, voice: { ...caps.voice, available: false, why: 'Drama 3 is not installed' } });
    expect(errorsOf(buildRequest(tts(), {}, mute))).toEqual(['Drama 3 is not installed']);
    const unknown = { state: caps.state, edit: caps.edit };
    expect(errorsOf(buildRequest(tts(), {}, unknown))).toEqual(['Studio did not say whether it can speak']);
  });
});

describe('music adapter', () => {
  it("makes an instrumental from the style alone, on Studio's default engine", () => {
    expect(buildRequest(music(), {}, caps)).toEqual({
      ok: true,
      request: { kind: 'music', target: 'music', params: { caption: 'slow jazz, piano', engine: 'yue2', seed: 7 } },
    });
  });

  it('takes the style and lyrics from connected text, then its own', () => {
    const built = buildRequest(
      music({ params: { seed: 7, lyrics: '[Chorus]\nla la' } }),
      { caption: said('female vocals'), lyrics: said('[Verse]\nhello') },
      caps,
    );
    expect(paramsOf(built)).toMatchObject({ caption: 'female vocals\n\nslow jazz, piano', lyrics: '[Verse]\nhello\n\n[Chorus]\nla la' });
  });

  it("offers the engines Studio has, its default first, with the chosen engine's settings and length", () => {
    const options = nodeOptions('music', caps);
    expect(options.params['engine']?.options).toEqual([
      { value: 'yue2', label: 'YuE2' },
      { value: 'music3', label: 'MiniMax Music 3' },
    ]);
    expect(options.ranges).toEqual({ seconds: { min: 10, max: 300, default: null, integer: false } });
    expect(options.chars).toEqual({ caption: 2000, lyrics: 6000 });
    expect(Object.keys(nodeOptions('music', caps, false, { engine: 'music3' }).ranges)).toEqual(['seconds', 'steps', 'dit_cfg', 'ar_cfg', 'top_k']);

    const built = buildRequest(music({ params: { seed: 7, engine: 'music3', seconds: 90, steps: 40 } }), {}, caps);
    expect(paramsOf(built)).toEqual({ caption: 'slow jazz, piano', engine: 'music3', seed: 7, seconds: 90, steps: 40 });
    // YuE2 has no sampling settings: a steps param left from MiniMax is not sent.
    expect(paramsOf(buildRequest(music({ params: { seed: 7, steps: 40 } }), {}, caps))).not.toHaveProperty('steps');
  });

  it("refuses no style, Studio's limits, a length out of range and a Studio without songs", () => {
    expect(errorsOf(buildRequest(music({ prompt: '' }), {}, caps))).toEqual(['Describe the style of the song or connect a Text node']);
    expect(errorsOf(buildRequest(music({ prompt: 'x'.repeat(2001) }), { lyrics: said('y'.repeat(6001)) }, caps))).toEqual([
      'At most 2000 characters of style',
      'At most 6000 characters of lyrics',
    ]);
    expect(errorsOf(buildRequest(music({ params: { seed: 7, seconds: 5 } }), {}, caps))).toEqual(['seconds is a number from 10 to 300']);
    expect(errorsOf(buildRequest(music(), {}, { state: caps.state, edit: caps.edit }))).toEqual([
      'Studio did not say whether it can make songs',
      'Studio offers no engine here',
    ]);
  });
});
