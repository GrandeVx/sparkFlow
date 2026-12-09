import { describe, expect, it } from 'vitest';
import { buildLtxRequest } from './adapters/ltx';
import { caps, edge, flow, node } from './fixtures';
import { leadingSilence, ltxLipSyncLine, silenceArgs, soundFromArgs } from './lipSync';
import { ltxAudioFrames, ltxOptions, ltxSoundArgs, ltxParamsSchema, ltxProblems, ltxWorkflow } from './ltx';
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

  it('says in plain words which inputs and looks it cannot use yet, and takes one audio', () => {
    expect(ltxProblems('LTX-2.5', ['prompt', 'first', 'last', 'refAudios'], 0)).toEqual([]);
    expect(ltxProblems('LTX-2.5', ['prompt', 'refs'], 0)).toEqual(['LTX-2.5 cannot use reference images (characters, places or pictures as references): connect a picture to First frame to start the clip on it, or choose a Studio engine (MiniMax H3) to use references']);
    expect(ltxProblems('LTX-2.5', ['refs', 'last', 'refVideos', 'refAudios', 'refAudios'], 2)).toEqual([
      'LTX-2.5 cannot use reference images and reference videos (characters, places or pictures as references): connect a picture to First frame to start the clip on it, or choose a Studio engine (MiniMax H3) to use references',
      'LTX-2.5 takes one audio: disconnect the others',
      'LTX-2.5 cannot use looks yet: remove them or choose a Studio engine',
    ]);
  });

  it('takes the length from a connected audio: the fewest 8k + 1 frames as long as it, at most the longest clip offered', () => {
    expect(ltxOptions(ltx, {}, true).params['frames']).toEqual({ options: [{ value: 'audio', label: 'From the audio' }], default: 'audio' });
    // 2.09 s is 50.2 frames: 49 would cut it, 57 does not. 2 s is 49 exactly, 0.1 s the shortest clip, 9; 20 s fits.
    expect([2.09, 2, 0.1, 5, 20].map((seconds) => ltxAudioFrames(seconds, 481, 'LTX-2.5'))).toEqual([57, 49, 9, 121, 481]);
    for (const seconds of [0.4, 1.23, 3.33, 7.77, 12.5, 19.9]) {
      const frames = Number(ltxAudioFrames(seconds, 481, 'LTX-2.5'));
      expect([frames % 8, frames >= seconds * 24, frames - 8 < seconds * 24 || frames === 9], String(seconds)).toEqual([1, true, true]);
    }
    expect(ltxAudioFrames(20.01, 481, 'LTX-2.5')).toBe(481);
    expect(ltxAudioFrames(20.1, 481, 'LTX-2.5')).toEqual(new Error('The audio is 20.1 s long; LTX-2.5 makes clips of up to 20 s: trim it or connect a shorter one'));
  });

  it('puts the original audio back under the clip: the picture copied, the audio padded or cut to its length', () => {
    expect(ltxSoundArgs({ video: '/m/clip.mp4', audio: '/m/take.wav', output: '/m/out.mp4' }, 2.0416667)).toEqual([
      'ffmpeg', '-hide_banner', '-nostdin', '-v', 'error', '-y',
      '-protocol_whitelist', 'file', '-i', '/m/clip.mp4',
      '-protocol_whitelist', 'file', '-i', '/m/take.wav',
      '-map', '0:v:0', '-map', '1:a:0',
      '-af', 'aformat=sample_rates=48000:channel_layouts=stereo,apad,atrim=end=2.042',
      '-c:v', 'copy', '-c:a', 'aac', '-b:a', '256k', '-ar', '48000',
      '-t', '2.042', '-movflags', '+faststart',
      '/m/out.mp4',
    ]);
    // From where lip sync cut the silence.
    expect(ltxSoundArgs({ video: '/m/clip.mp4', audio: '/m/take.wav', output: '/m/out.mp4' }, 2, 0.403).slice(10, 16)).toEqual(['-ss', '0.403', '-protocol_whitelist', 'file', '-i', '/m/take.wav']);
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

  it('records the first and last frames and the audio, and the length of the audio', () => {
    const inputs = {
      first: [{ type: 'image' as const, path: 'uploads/a.png' }],
      last: [{ type: 'image' as const, path: '@media/frame-b1.png' }],
      refAudios: [{ type: 'audio' as const, path: 'voice/take.wav' }],
    };
    const built = buildLtxRequest(video({ frames: 49, lipSync: false }), inputs, ltx, ['first', 'last', 'refAudios'], 3.3);
    expect(built.ok && built.request.params).toEqual({ ...params, frames: 81, first: 'uploads/a.png', last: '@media/frame-b1.png', audio: 'voice/take.wav' });
    expect(built.ok && ltxParamsSchema.safeParse(built.request.params).success).toBe(true);
    expect(buildLtxRequest(video(), { first: inputs.first }, ltx, ['first'])).toMatchObject({ ok: true, request: { params: { frames: 121, first: 'uploads/a.png' } } });
    expect(buildLtxRequest(video({ lipSync: false }), inputs, ltx, ['refAudios'], 25)).toEqual({ ok: false, errors: ['The audio is 25 s long; LTX-2.5 makes clips of up to 20 s: trim it or connect a shorter one'] });
    expect(buildLtxRequest(video(), inputs, ltx, ['refAudios'], new Error('Studio could not read the sound'))).toEqual({ ok: false, errors: ['Studio could not read the sound'] });
    const two = { refAudios: [...inputs.refAudios, { type: 'audio' as const, path: 'voice/other.wav' }] };
    expect(buildLtxRequest(video(), two, ltx, ['refAudios'], 3)).toEqual({ ok: false, errors: ['LTX-2.5 takes one audio: disconnect the others'] });
  });

  it('lip-syncs a connected audio unless turned off: guided, prompted, from the first sound, up to 15 s', () => {
    const inputs = { first: [{ type: 'image' as const, path: 'uploads/a.png' }], refAudios: [{ type: 'audio' as const, path: 'voice/take.wav' }] };
    const synced = { ...params, prompt: `A fox in the snow.\n\n${ltxLipSyncLine}`, cfg: 3, modality: 3, first: 'uploads/a.png', audio: 'voice/take.wav' };
    // 3.3 s with 0.45 s of silence first: 2.85 s, 72 frames.
    expect(buildLtxRequest(video(), inputs, ltx, ['first', 'refAudios'], 3.3, 0.45)).toEqual({ ok: true, request: { kind: 'video', target: 'ltx', params: { ...synced, frames: 73, audioStart: 0.45 } } });
    expect(buildLtxRequest(video({ cfg: 1.5, modality: 5 }), inputs, ltx, ['first', 'refAudios'], 3.3)).toMatchObject({ ok: true, request: { params: { cfg: 1.5, modality: 5, frames: 81 } } });
    expect(buildLtxRequest(video({ modality: 20 }), inputs, ltx, ['refAudios'], 3)).toEqual({ ok: false, errors: ['modality is a number from 1 to 10'] });
    // Off, or with no audio: as before, the silence kept.
    const off = buildLtxRequest(video({ lipSync: false }), inputs, ltx, ['first', 'refAudios'], 3.3, 0.45);
    expect(off.ok && [off.request.params['prompt'], off.request.params['cfg'], 'modality' in off.request.params, off.request.params['frames']]).toEqual(['A fox in the snow.', 1, false, 81]);
    expect(buildLtxRequest(video(), {}, ltx, ['prompt'])).toEqual({ ok: true, request: { kind: 'video', target: 'ltx', params } });
    // Past 15 s after the silence: refused with what to do; 15.4 s with 0.5 s of silence fits.
    expect(buildLtxRequest(video(), inputs, ltx, ['refAudios'], 18)).toEqual({ ok: false, errors: ['The audio is 18 s long; lip sync takes up to 15 s at a time: cut it into parts with a Trim node, or turn lip sync off'] });
    expect(buildLtxRequest(video(), inputs, ltx, ['refAudios'], 15.4, 0.5)).toMatchObject({ ok: true, request: { params: { frames: 361 } } });
    // A sound silent to its end (silencedetect reads its first 10 s): nothing to follow.
    expect(buildLtxRequest(video(), inputs, ltx, ['refAudios'], 9.98, 9.95)).toEqual({ ok: false, errors: ['The audio is silent: lip sync finds no sound to follow'] });
    // Its settings: CFG 3 and the lip-sync strength, offered only with an audio and lip sync on.
    expect([ltxOptions(ltx, {}, true).ranges['cfg']?.default, ltxOptions(ltx, {}, true).ranges['modality']]).toEqual([3, { min: 1, max: 10, default: 3, integer: false }]);
    expect([ltxOptions(ltx, { lipSync: false }, true).ranges['modality'], ltxOptions(ltx, {}).ranges['modality'], ltxOptions(ltx, {}).ranges['cfg']?.default]).toEqual([undefined, undefined, 1]);
  });

  it('finds the silence a sound starts with in silencedetect\'s report, and cuts it', () => {
    expect(silenceArgs('/w/sound')).toEqual(['ffmpeg', '-hide_banner', '-nostdin', '-nostats', '-v', 'info', '-t', '10', '-protocol_whitelist', 'file', '-i', '/w/sound', '-af', 'silencedetect=noise=-35dB:d=0.1', '-vn', '-f', 'null', '-']);
    const report = (start: string, end: string) => `Input #0, mp3\n[silencedetect @ 0x1] silence_start: ${start}\n[silencedetect @ 0x1] silence_end: ${end} | silence_duration: 0.4\n[silencedetect @ 0x1] silence_start: 7.2\n`;
    // The first word's attack is kept: 0.05 s before the silence ends.
    expect([report('0', '0.452744'), report('-0.002', '1.2'), report('2.5', '2.9'), report('0', '0.03'), 'no silence at all'].map(leadingSilence)).toEqual([0.403, 1.15, 0, 0, 0]);
    expect(soundFromArgs('/w/sound', 0.403, '/w/cut.wav')).toEqual(['ffmpeg', '-hide_banner', '-nostdin', '-v', 'error', '-y', '-ss', '0.403', '-protocol_whitelist', 'file', '-i', '/w/sound', '-map', '0:a:0', '-c:a', 'pcm_s16le', '/w/cut.wav']);
  });

  it('refuses an empty prompt, out-of-range numbers, references and looks', () => {
    const look = { id: 'r', strength: 1 };
    expect(buildLtxRequest(video({ steps: 30, cfg: 9 }, { prompt: '', looks: [look] }), {}, ltx, ['first', 'refs'])).toEqual({
      ok: false,
      errors: [
        'Write a prompt or connect a Text node',
        'LTX-2.5 cannot use reference images (characters, places or pictures as references): connect a picture to First frame to start the clip on it, or choose a Studio engine (MiniMax H3) to use references',
        'LTX-2.5 cannot use looks yet: remove them or choose a Studio engine',
        'steps is a whole number from 4 to 16',
        'cfg is a number from 1 to 4',
      ],
    });
  });
});

describe('LTX-2.5 workflow', () => {
  it("loads the uncensored build unless it is given the active package's files", () => {
    expect(ltxWorkflow(params, 'p')['1']?.inputs['unet_name']).toBe('ltx25_uncensored_v1.1-fp8_scaled.safetensors');
    const models = { unet_name: 'c/diffusion_models/d.gguf', clip_name: 'c/text_encoders/t.safetensors', video_vae_name: 'c/vae/v.safetensors', audio_vae_name: 'c/vae/a.safetensors' };
    expect(ltxWorkflow(params, 'p', {}, models)['1']?.inputs).toEqual(models);
    expect(ltxWorkflow({ ...params, first: 'uploads/a.png' }, 'p', { 'uploads/a.png': 'a.png' }, models)['1']?.inputs).toEqual(models);
  });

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

  it("holds a first frame and an audio with the pack's LTXV25VidToVideo, at twice the size for its half-size latent", () => {
    const names = { 'uploads/a.png': 'spark-flow-1.png', 'voice/take.wav': 'spark-flow-2.wav', '@media/frame-b1.png': 'spark-flow-3.png' };
    const graph = ltxWorkflow({ ...params, width: 1024, height: 576, frames: 49, first: 'uploads/a.png', audio: 'voice/take.wav' }, 'video/spark-flow', names);
    expect(Object.fromEntries(Object.entries(graph).map(([id, one]) => [id, one.class_type]))).toEqual({
      '1': 'LTXV25ModelsLoader',
      '11': 'LoadImage',
      '13': 'LoadAudio',
      '14': 'LTXV25VidToVideo',
      '8': 'KSampler',
      '9': 'LTXV25AVDecode',
      '10': 'SaveVideo',
    });
    expect([graph['11']?.inputs, graph['13']?.inputs]).toEqual([{ image: 'spark-flow-1.png' }, { audio: 'spark-flow-2.wav' }]);
    expect(graph['14']?.inputs).toEqual({
      model: ['1', 0],
      clip: ['1', 1],
      vae: ['1', 2],
      audio_vae: ['1', 3],
      mode: 'i2v',
      prompt: 'A fox in the snow.',
      negative_prompt: '',
      width: 2048,
      height: 1152,
      length: 49,
      frame_rate: 24,
      batch_size: 1,
      images: ['11', 0],
      image_strength: 1,
      img_compression: 18,
      reference_audio: ['13', 0],
      length_from_audio: false,
    });
    expect(graph['8']?.inputs).toMatchObject({ model: ['14', 0], positive: ['14', 1], negative: ['14', 2], latent_image: ['14', 3], seed: 7, steps: 8, cfg: 1 });
    expect(graph['9']?.inputs).toMatchObject({ latent: ['8', 0] });

    // An audio alone is text to video made to it.
    const voiced = ltxWorkflow({ ...params, audio: 'voice/take.wav' }, 'p', names);
    expect([Object.keys(voiced), voiced['14']?.inputs['mode'], 'images' in (voiced['14']?.inputs ?? {})]).toEqual([['1', '8', '9', '10', '13', '14'], 't2v', false]);

    // A last frame: a keyframe at the end of the video half, cut off before the decode.
    const framed = ltxWorkflow({ ...params, first: 'uploads/a.png', last: '@media/frame-b1.png' }, 'p', names);
    expect(Object.fromEntries(Object.entries(framed).map(([id, one]) => [id, one.class_type]))).toMatchObject({
      '12': 'LoadImage',
      '15': 'LTXVSeparateAVLatent',
      '16': 'LTXVAddGuide',
      '17': 'LTXVConcatAVLatent',
      '18': 'LTXV25CropVideoGuide',
    });
    expect(framed['12']?.inputs).toEqual({ image: 'spark-flow-3.png' });
    expect(framed['16']?.inputs).toEqual({ positive: ['14', 1], negative: ['14', 2], vae: ['1', 2], latent: ['15', 0], image: ['12', 0], frame_idx: -1, strength: 1 });
    expect(framed['8']?.inputs).toMatchObject({ positive: ['16', 0], negative: ['16', 1], latent_image: ['17', 0] });
    expect(framed['9']?.inputs).toMatchObject({ latent: ['18', 2] });
    for (const one of [graph, voiced, framed]) {
      const links = Object.values(one).flatMap((node) => Object.values(node.inputs).filter((value) => Array.isArray(value)));
      expect(links.every(([id]) => id in one)).toBe(true);
    }
    // An input that was not sent is a mistake of ours, not a run with a missing frame.
    expect(() => ltxWorkflow({ ...params, first: 'uploads/a.png' }, 'p')).toThrow('uploads/a.png was not sent to LTX-2.5');
  });

  it('adds modality guidance to the model the KSampler samples with, for lip sync', () => {
    const names = { 'uploads/a.png': 'a.png', 'voice/take.wav': 't.wav', '@media/frame-b1.png': 'b.png' };
    const synced = { ...params, first: 'uploads/a.png', audio: 'voice/take.wav', cfg: 3, modality: 3 };
    const graph = ltxWorkflow(synced, 'p', names);
    expect(graph['19']).toEqual({ class_type: 'LTXVModalityGuidance', inputs: { model: ['14', 0], modality_scale: 3, start_percent: 0, end_percent: 1 } });
    expect(graph['8']).toMatchObject({ class_type: 'KSampler', inputs: { model: ['19', 0], positive: ['14', 1], cfg: 3, steps: 8, sampler_name: 'euler', scheduler: 'simple' } });
    expect(ltxWorkflow({ ...synced, last: '@media/frame-b1.png' }, 'p', names)['8']?.inputs).toMatchObject({ model: ['19', 0], positive: ['16', 0] });
    // Without it, as before.
    expect([ltxWorkflow({ ...synced, modality: undefined }, 'p', names)['19'], ltxWorkflow({ ...synced, modality: undefined }, 'p', names)['8']?.inputs['model']]).toEqual([undefined, ['14', 0]]);
    for (const one of [graph, ltxWorkflow({ ...synced, last: '@media/frame-b1.png' }, 'p', names)]) {
      const links = Object.values(one).flatMap((node) => Object.values(node.inputs).filter((value) => Array.isArray(value)));
      expect(links.every(([id]) => id in one)).toBe(true);
    }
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
    // A first frame, and another take of it; an audio.
    const picture = (path: string) => node('p', 'upload', { asset: { type: 'image', path } });
    const first = inputsHash(flow([picture('uploads/a.png'), video()], [edge('p', 'v', 'first')]), 'v', caps);
    expect(first).not.toBe(base);
    expect(inputsHash(flow([picture('uploads/b.png'), video()], [edge('p', 'v', 'first')]), 'v', caps)).not.toBe(first);
    expect(inputsHash(flow([picture('uploads/a.png'), video()], [edge('p', 'v', 'last')]), 'v', caps)).not.toBe(first);
    const sound = node('s', 'upload', { asset: { type: 'audio', path: 'voice/take.wav' } });
    const voiced = (extra = {}) => inputsHash(flow([sound, video(extra)], [edge('s', 'v', 'refAudios')]), 'v', caps);
    expect(voiced()).not.toBe(base);
    // The length is the audio's: the hidden one (or "From the audio" picked) changes nothing; the others still count.
    expect([voiced({ frames: 49 }), voiced({ frames: 'audio' })]).toEqual([voiced(), voiced()]);
    expect(voiced({ size: '1024x576' })).not.toBe(voiced());
  });
});
