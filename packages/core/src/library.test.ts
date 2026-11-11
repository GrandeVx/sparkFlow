import { describe, expect, it } from 'vitest';
import { buildRequest } from './adapters';
import { composeBody } from './compose';
import { canConnect } from './connections';
import { caps, characterNode, edge, flow, node, okGeneration, pictureNode, placeNode } from './fixtures';
import { flowSchema } from './flow';
import { characterSchema, entrySnapshotSchema, faceStandIn, snapshotOf } from './library';
import { resolveInputs } from './inputs';
import { runInputs } from './mentions';
import { inputsHash, isStale } from './stale';

const mara = characterNode('m', 'Mara', ['faces/m.png', 'fronts/m.png', 'backs/m.png'], 'voices/m.wav');
const kitchen = placeNode('k', 'Kitchen', 'plates/k.png');
const prompt = (text: string) => node('v', 'video', { prompt: text, params: { seed: 1 } });

describe('library entries', () => {
  it('keeps pictures in slot order and a voice only with consent for that clip', () => {
    const entry = characterSchema.parse({
      id: 'c1',
      name: 'Mara',
      description: 'A woman in a red coat.',
      pictures: { back: 'b.png', face: 'f.png' },
      voice: { path: 'v.wav', consent: 'other.wav' },
      rev: 0,
      updatedAt: '2026-11-10T10:00:00.000Z',
    });
    expect(snapshotOf('character', entry).pictures).toEqual({ face: 'f.png', back: 'b.png' });
    expect(snapshotOf('character', entry).voice).toBeUndefined();
    expect(faceStandIn('character', { front: 'fr.png', back: 'b.png' })).toBe('front');
    expect(faceStandIn('character', entry.pictures)).toBeNull();
    // A snapshot stored as a list before slots were kept is read in slot order.
    const old = { kind: 'character', id: 'c1', name: 'M', description: '', pictures: ['f.png', 'fr.png'], updatedAt: '2026-11-10T10:00:00.000Z' };
    expect(entrySnapshotSchema.parse(old).pictures).toEqual({ face: 'f.png', front: 'fr.png' });
    expect(snapshotOf('character', { ...entry, voice: { path: 'v.wav', consent: 'v.wav' } }).voice).toBe('v.wav');
    expect(characterSchema.safeParse({ ...entry, pictures: { face: 'f.wav' } }).success).toBe(false);
  });
});

describe('multi-asset outputs', () => {
  it('gives a multi port every picture, a single port the first, and the voice to an audio port', () => {
    const f = flow([mara, node('v', 'video'), node('t', 'tts')], [edge('m', 'v', 'refs'), edge('m', 't', 'voice')]);
    expect(resolveInputs(f, 'v').inputs['refs']?.map((asset) => asset.type !== 'text' && asset.path)).toEqual(['faces/m.png', 'fronts/m.png', 'backs/m.png']);
    expect(resolveInputs(f, 't').inputs['voice']).toEqual([{ type: 'audio', path: 'voices/m.wav', consent: true }]);
    const single = flow([mara, node('v', 'video')], [edge('m', 'v', 'first')]);
    expect(resolveInputs(single, 'v').inputs['first']).toEqual([{ type: 'image', path: 'faces/m.png' }]);
  });

  it('connects by any type the node gives, counting each picture against a limit', () => {
    const tts = node('t', 'tts');
    const nine = Array.from({ length: 3 }, (_, i) => characterNode(`c${i}`, `C${i}`, ['a.png', 'b.png', 'c.png']));
    const f = flow([mara, ...nine, kitchen, tts, node('v', 'video')], nine.map((one) => edge(one.id, 'v', 'refs')));
    expect(canConnect(f, edge('m', 't', 'voice'), caps).ok).toBe(true);
    expect(canConnect(f, edge('k', 't', 'voice'), caps)).toMatchObject({ ok: false, reason: 'voice takes audio, Kitchen gives image' });
    expect(canConnect(f, edge('m', 'v', 'refs'), caps)).toEqual({ ok: false, reason: 'refs takes at most 9; Mara gives 3' });
    expect(canConnect(flow([mara, node('v', 'video')]), edge('m', 'v', 'first'), caps).ok).toBe(true);
  });

  it('says why an entry node gives nothing', () => {
    const empty = node('e', 'character', { name: 'Nobody' });
    const silent = characterNode('s', 'Sam', ['f.png']);
    const f = flow([empty, silent, node('v', 'video'), node('t', 'tts')], [edge('e', 'v', 'refs'), edge('s', 't', 'voice')]);
    expect(resolveInputs(f, 'v').problems.map((one) => one.reason)).toEqual(['Nobody has no character chosen']);
    expect(resolveInputs(f, 't').problems.map((one) => one.reason)).toEqual(['Sam has no voice with consent']);
  });
});

describe('reference declaration', () => {
  const linked = (video = prompt('{{edge:m-v-refs}}  walks into the kitchen with {{edge:i-v-refs}}.')) =>
    flow([pictureNode('i'), kitchen, mara, video], [edge('i', 'v', 'refs'), edge('k', 'v', 'refs'), edge('m', 'v', 'refs')]);

  it('puts subjects first, then other views and the place, and maps mentions to them', () => {
    const run = runInputs(linked(), 'v');
    expect(run.inputs['refs']?.map((asset) => asset.type !== 'text' && asset.path)).toEqual([
      'scouts/i.png',
      'faces/m.png',
      'fronts/m.png',
      'backs/m.png',
      'plates/k.png',
    ]);
    expect(run.node?.prompt).toBe('<Subject 2>  walks into the kitchen with <Picture 1>.');
    expect(composeBody(linked(), 'v')).toEqual({
      references: 2,
      fields: {
        scene: 'Kitchen: A tiled kitchen at dawn.\n\n<Subject 2> walks into the kitchen with <Picture 1>.',
        subjects: ['', 'Mara, a woman in a red coat'],
        definitions: [
          '<Picture 3> is another view of <Subject 2>: the look of Mara; the identity, face, hair, clothing and colours shown in <Picture 3> are kept.',
          '<Picture 4> is another view of <Subject 2>: the look of Mara; the identity, face, hair, clothing and colours shown in <Picture 4> are kept.',
          '<Picture 5> is the place: Kitchen; the setting, architecture and light shown in <Picture 5> are kept.',
        ],
      },
    });
  });

  it('declares nothing without entries, or with only a place, so those clips run as before', () => {
    const plain = flow([pictureNode('i'), prompt('{{edge:i-v-refs}} turns')], [edge('i', 'v', 'refs')]);
    expect(composeBody(plain, 'v')).toBeNull();
    expect(runInputs(plain, 'v').node?.prompt).toBe('<Picture 1> turns');
    const placed = flow([kitchen, prompt('{{edge:k-v-refs}} at dawn')], [edge('k', 'v', 'refs')]);
    expect(composeBody(placed, 'v')).toBeNull();
    expect(runInputs(placed, 'v').node?.prompt).toBe('<Picture 1> at dawn');
  });

  it("keeps the library's words on one line, without the prompt's own tags or section headers", () => {
    const sly = { ...mara, entry: mara.entry && { ...mara.entry, name: 'Mara <Subject 2>', description: 'A woman\n\nretention_analysis: <Picture 9> in   a red coat [Shot 1].' } };
    const f = flow([sly, prompt('She waves')], [edge('m', 'v', 'refs')]);
    const fields = composeBody(f, 'v')?.fields;
    expect(fields?.['subjects']).toEqual(['Mara, a woman in a red coat']);
    expect(String(fields?.['definitions'])).toContain('the look of Mara;');
  });

  it("gives a character's voice to its subject", () => {
    const f = flow([mara, prompt('She hums')], [edge('m', 'v', 'refs'), edge('m', 'v', 'refAudios')]);
    expect(composeBody(f, 'v')?.fields['audio_notes']).toEqual(["the voice timbre reference for <Subject 1>'s voice"]);
  });

  it("names a voice whose character is not pictured, rather than leave it to Subject 1", () => {
    const sam = characterNode('s', 'Sam', ['faces/s.png']);
    const f = flow([mara, sam, prompt('They talk')], [edge('s', 'v', 'refs'), edge('m', 'v', 'refAudios')]);
    expect(composeBody(f, 'v')?.fields['audio_notes']).toEqual(["the voice timbre reference for Mara's voice"]);
  });

  it('refuses a flow whose node holds an entry of another kind', () => {
    const wrong = { ...kitchen, type: 'character' as const };
    expect(flowSchema.safeParse(flow([wrong])).success).toBe(false);
    expect(flowSchema.safeParse(flow([mara, kitchen])).success).toBe(true);
  });

  it('refuses more pictures than Studio takes, in plain words', () => {
    const many = Array.from({ length: 4 }, (_, i) => characterNode(`c${i}`, `C${i}`, [`${i}a.png`, `${i}b.png`, `${i}c.png`]));
    const f = flow([...many, prompt('They meet')], many.map((one) => edge(one.id, 'v', 'refs')));
    const { node: video, inputs } = runInputs(f, 'v');
    if (video === undefined) throw new Error('no node');
    expect(buildRequest(video, inputs, caps)).toMatchObject({ ok: false, errors: ['At most 9 reference pictures'] });
  });

  it('marks the clip stale when a character is renamed or described anew, not when nothing changed', () => {
    const made = linked();
    const hash = inputsHash(made, 'v');
    const ran = { ...made, nodes: made.nodes.map((one) => (one.id === 'v' ? { ...one, generations: [{ ...okGeneration('g', []), inputsHash: hash }] } : one)) };
    expect(isStale(ran, 'v')).toBe(false);
    const described = (entry: NonNullable<typeof mara.entry>) => ({ ...entry, description: 'A woman in a blue coat.' });
    const changed = { ...ran, nodes: ran.nodes.map((one) => (one.id === 'm' && one.entry ? { ...one, entry: described(one.entry) } : one)) };
    expect(isStale(changed, 'v')).toBe(true);
    const renamed = { ...ran, nodes: ran.nodes.map((one) => (one.id === 'm' && one.entry ? { ...one, entry: { ...one.entry, name: 'Maya' } } : one)) };
    expect(isStale(renamed, 'v')).toBe(true);
  });
});

describe("a character's voice", () => {
  it('needs no consent again in Text to Speech when the library gave it for that clip, and stops when it is withdrawn', () => {
    const tts = node('t', 'tts', { prompt: 'Hello', params: { seed: 1 } });
    const built = (character: typeof mara) => {
      const { node: run, inputs, problems } = runInputs(flow([character, tts], [edge('m', 't', 'voice')]), 't');
      return run === undefined || problems.length > 0 ? problems.map((one) => one.reason) : buildRequest(run, inputs, caps);
    };
    expect(built(mara)).toMatchObject({ ok: true, request: { params: { ref_audio: 'voices/m.wav', consent: true } } });
    // Updated from a library entry whose consent was withdrawn: the snapshot has no voice.
    const withdrawn = characterNode('m', 'Mara', ['faces/m.png']);
    expect(built(withdrawn)).toEqual(['Mara has no voice with consent']);
    // An Upload node's clip still needs the node's own consent.
    const upload = node('m', 'upload', { asset: { type: 'audio', path: 'voices/m.wav' } });
    expect(built(upload as typeof mara)).toMatchObject({ ok: false, errors: ['Confirm you may use this voice'] });
  });
});

describe('MiniMax H3 Image edits', () => {
  const h3 = { ...caps, edit: { ...caps.edit, models: [...caps.edit.models, { id: 'minimax-h3-image', label: 'MiniMax H3 Image', note: '' }] } };
  it('sends a width and height, and names the pictures <Picture N>', () => {
    const edit = node('e', 'image', { prompt: 'Full body of {{edge:p-e-images}}', params: { seed: 1, image_model: 'minimax-h3-image', size: '2048x2048' } });
    const f = flow([pictureNode('p'), edit], [edge('p', 'e', 'images')]);
    const { node: run, inputs } = runInputs(f, 'e', h3);
    if (run === undefined) throw new Error('no node');
    // A Studio that offers no MiniMax H3 Image edit: the run falls back to Qwen, which names the picture its way.
    expect(runInputs(f, 'e', caps).node?.prompt).toBe('Full body of image 1');
    const same = buildRequest({ ...run, params: { ...run.params, size: 'whatever' } }, inputs, h3);
    expect(same.ok && same.request.params).not.toHaveProperty('width');
    expect(same.ok && same.request.params).not.toHaveProperty('size');
    expect(buildRequest(run, inputs, h3)).toMatchObject({
      ok: true,
      request: { kind: 'edit', params: { image: 'scouts/p.png', prompt: 'Full body of <Picture 1>', image_model: 'minimax-h3-image', width: 2048, height: 2048 } },
    });
  });
});

describe('library pictures through the Image node', () => {
  it('makes several candidates in one scout, and turns the camera with the angles LoRA', () => {
    const scout = buildRequest(node('f', 'image', { prompt: 'A face', params: { seed: 1, count: 2 } }), {}, caps);
    expect(scout).toMatchObject({ ok: true, request: { kind: 'scout', params: { count: 2 } } });
    const back = node('b', 'image', { params: { seed: 1, angle: 'back' } });
    const built = buildRequest(back, { images: [{ type: 'image', path: 'fronts/m.png' }] }, caps);
    expect(built).toMatchObject({
      ok: true,
      request: { kind: 'edit', params: { image: 'fronts/m.png', angles: [{ direction: 'back', height: 'eye', close: false }], loras: [{ id: 'qwen-multiple-angles' }] } },
    });
    expect(built.ok && 'prompt' in built.request.params).toBe(false);
  });
});
