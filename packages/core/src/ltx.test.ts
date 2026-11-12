import { describe, expect, it } from 'vitest';
import { buildLtxRequest } from './adapters/ltx';
import { caps, edge, flow, node } from './fixtures';
import { ltxOptions, ltxParamsSchema, ltxProblems, ltxWorkflow } from './ltx';
import { inputsHash } from './stale';

const ltx = { id: 'ltx25', label: 'LTX-2.5' };
const video = (params = {}, extra = {}) => node('v', 'video', { prompt: 'A fox in the snow.', params: { quality: 'ltx25', seed: 7, ...params }, ...extra });
const params = { engine: 'ltx25', prompt: 'A fox in the snow.', negative: '', width: 1280, height: 704, frames: 121, steps: 8, cfg: 1, seed: 7 };

describe('LTX-2.5 options', () => {
  it('offers sizes of the chosen shape that are multiples of 32, the largest by default, and lengths of 8k + 1 frames', () => {
    const { params: specs, ranges } = ltxOptions(ltx, {});
    expect(specs['quality']).toEqual({ options: [{ value: 'ltx25', label: 'LTX-2.5' }], default: 'ltx25' });
    expect(specs['size']?.default).toBe('1280x704');
    expect(ltxOptions(ltx, { aspect: '9:16' }).params['size']?.options.map((one) => one.value)).toEqual(['448x768', '576x1024', '704x1280']);
    // A shape LTX does not offer (Studio's 4:3) falls back to 16:9.
    expect(ltxOptions(ltx, { aspect: '4:3' }).params['size']?.default).toBe('1280x704');
    for (const shape of ['16:9', '9:16', '1:1']) {
      for (const option of ltxOptions(ltx, { aspect: shape }).params['size']?.options ?? []) {
        expect(String(option.value).split('x').every((one) => Number(one) % 32 === 0), String(option.value)).toBe(true);
      }
    }
    // The largest sizes stop at 5 s until longer clips are measured; smaller ones go to 10 s.
    expect(specs['frames']?.options.map((one) => [one.label, one.value])).toEqual([['2s', 49], ['4s', 97], ['5s', 121], ['8s', 193], ['10s', 241], ['15s', 361], ['20s', 481]]);
    expect(ltxOptions(ltx, { aspect: '1:1', size: '960x960' }).params['frames']?.options.at(-1)?.value).toBe(481);
    const small = ltxOptions(ltx, { size: '1024x576' }).params['frames'];
    expect(small?.options.map((one) => [one.label, one.value])).toEqual([['2s', 49], ['4s', 97], ['5s', 121], ['8s', 193], ['10s', 241], ['15s', 361], ['20s', 481]]);
    expect(small?.options.every((one) => Number(one.value) % 8 === 1)).toBe(true);
    expect(specs['frames']?.options.every((one) => Number(one.value) % 8 === 1)).toBe(true);
    expect(specs['frames']?.default).toBe(121);
    expect([ranges['steps'], ranges['cfg']]).toEqual([
      { min: 4, max: 16, default: 8, integer: true },
      { min: 1, max: 4, default: 1, integer: false },
    ]);
  });

  it('says in plain words which inputs and looks it cannot use yet', () => {
    expect(ltxProblems('LTX-2.5', ['prompt'], 0)).toEqual([]);
    expect(ltxProblems('LTX-2.5', ['prompt', 'first'], 0)).toEqual(['LTX-2.5 cannot use the first frame yet: disconnect it or choose a Studio engine']);
    expect(ltxProblems('LTX-2.5', ['refs', 'last', 'first', 'refAudios'], 2)).toEqual([
      'LTX-2.5 cannot use the first frame, last frame, reference images and reference audio yet: disconnect them or choose a Studio engine',
      'LTX-2.5 cannot use looks yet: remove them or choose a Studio engine',
    ]);
  });
});

describe('LTX-2.5 request', () => {
  it('records the prompt, size, length, steps, CFG, seed and negative prompt, with defaults', () => {
    expect(buildLtxRequest(video(), {}, ltx, ['prompt'])).toEqual({ ok: true, request: { kind: 'video', target: 'ltx', params } });
    const built = buildLtxRequest(
      video({ aspect: '1:1', size: '768x768', frames: 49, steps: 12, cfg: '2.5', negative: ' blur ' }),
      { prompt: [{ type: 'text', text: '[VISUAL] Snow.' }] },
      ltx,
      ['prompt'],
    );
    expect(built.ok && built.request.params).toEqual({ ...params, prompt: '[VISUAL] Snow.\n\nA fox in the snow.', width: 768, height: 768, frames: 49, steps: 12, cfg: 2.5, negative: 'blur' });
    expect(built.ok && ltxParamsSchema.safeParse(built.request.params).success).toBe(true);
  });

  it('refuses an empty prompt, out-of-range numbers, frames, references and looks', () => {
    const look = { id: 'r', strength: 1 };
    expect(buildLtxRequest(video({ steps: 30, cfg: 9 }, { prompt: '', looks: [look] }), {}, ltx, ['first', 'refs'])).toEqual({
      ok: false,
      errors: [
        'Write a prompt or connect a Text node',
        'LTX-2.5 cannot use the first frame and reference images yet: disconnect them or choose a Studio engine',
        'LTX-2.5 cannot use looks yet: remove them or choose a Studio engine',
        'steps is a whole number from 4 to 16',
        'cfg is a number from 1 to 4',
      ],
    });
  });
});

describe('LTX-2.5 workflow', () => {
  it("is the community API graph with the run's values in place", () => {
    const graph = ltxWorkflow(params, 'video/spark-flow');
    expect(Object.keys(graph)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']);
    expect(Object.fromEntries(Object.entries(graph).map(([id, one]) => [id, one.class_type]))).toEqual({
      '1': 'LTXV25ModelsLoader',
      '2': 'CLIPTextEncode',
      '3': 'CLIPTextEncode',
      '4': 'LTXVConditioning',
      '5': 'EmptyLTXVLatentVideo',
      '6': 'LTXVEmptyLatentAudio',
      '7': 'LTXVConcatAVLatent',
      '8': 'KSampler',
      '9': 'LTXV25AVDecode',
      '10': 'SaveVideo',
    });
    expect(graph['2']?.inputs).toEqual({ clip: ['1', 1], text: 'A fox in the snow.' });
    expect(graph['3']?.inputs).toEqual({ clip: ['1', 1], text: '' });
    expect(graph['4']?.inputs).toEqual({ positive: ['2', 0], negative: ['3', 0], frame_rate: 24 });
    expect(graph['5']?.inputs).toEqual({ width: 1280, height: 704, length: 121, batch_size: 1 });
    expect(graph['6']?.inputs).toEqual({ audio_vae: ['1', 3], frames_number: 121, frame_rate: 24, batch_size: 1 });
    expect(graph['8']?.inputs).toEqual({
      model: ['1', 0],
      positive: ['4', 0],
      negative: ['4', 1],
      latent_image: ['7', 0],
      seed: 7,
      steps: 8,
      cfg: 1,
      sampler_name: 'euler',
      scheduler: 'simple',
      denoise: 1,
    });
    expect(graph['10']?.inputs).toEqual({ video: ['9', 0], filename_prefix: 'video/spark-flow', format: 'auto', codec: 'auto' });
    // Every link points at a node of the graph.
    const links = Object.values(graph).flatMap((one) => Object.values(one.inputs).filter((value) => Array.isArray(value)));
    expect(links.every(([id]) => id in graph)).toBe(true);
  });

  it('takes only sizes of multiples of 32 and lengths of 8k + 1 frames', () => {
    expect(ltxParamsSchema.safeParse({ ...params, height: 720 }).success).toBe(false);
    expect(ltxParamsSchema.safeParse({ ...params, frames: 120 }).success).toBe(false);
  });
});

describe('LTX-2.5 stale marker', () => {
  it('counts the engine and every LTX param, and no Studio size fallback', () => {
    const hashOf = (extra: Record<string, string | number>) => inputsHash(flow([video(extra)]), 'v', caps);
    const base = hashOf({});
    for (const change of [{ quality: 'fh8' }, { aspect: '1:1' }, { size: '1024x576' }, { frames: 49 }, { steps: 9 }, { cfg: 2 }, { seed: 8 }, { negative: 'blur' }]) {
      expect(hashOf(change), JSON.stringify(change)).not.toBe(base);
    }
    // A megapixels Studio's limits no longer take is left over from Studio: it changes nothing here.
    const leftover = flow([video({ megapixels: 9 })]);
    expect(inputsHash(leftover, 'v', caps)).toBe(inputsHash(leftover, 'v'));
    expect(inputsHash(flow([node('t', 'text', { prompt: 'x' }), video()], [edge('t', 'v', 'prompt')]), 'v', caps)).not.toBe(base);
  });
});
