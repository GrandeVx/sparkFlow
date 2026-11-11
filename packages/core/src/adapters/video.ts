import { lookProblems, lorasParam } from '../looks';
import { nodeOptions } from '../options';
import { videoSize } from '../videoSize';
import { choose, pathsOf, promptOf, rangeValue, seedOf, settle, type Adapter } from './shared';

// A `video` job (app/server.py build() and references()): text to video, from a first and/or last frame, or from
// references (MiniMax H3 Ref2VA). Studio refuses references with a first or last frame, and reference audio alone.
// The size is always the node's own (`preset: "custom"` with `width` and `height`, app/server.py custom()); `steps`
// only when set, else the engine's passes. Looks go as `loras`.
export const videoAdapter: Adapter = (node, inputs, caps) => {
  const { state } = caps;
  const prompt = promptOf(node, inputs);
  const [image] = pathsOf(inputs, 'first');
  const [last] = pathsOf(inputs, 'last');
  const references = pathsOf(inputs, 'refs');
  const videos = pathsOf(inputs, 'refVideos');
  const audios = pathsOf(inputs, 'refAudios');
  const looks = node.looks ?? [];
  const referenced = references.length + videos.length + audios.length > 0;
  const over = (count: number, limit: number, what: string) => (count > limit ? [`At most ${limit} ${what}`] : []);
  const errors = [
    ...(prompt === '' ? ['Write a prompt or connect a Text node'] : []),
    ...(last !== undefined && !state.last_frame ? ['Studio takes no last frame here'] : []),
    ...(referenced && (image !== undefined || last !== undefined)
      ? ['References do not combine with a first or last frame']
      : []),
    ...(audios.length > 0 && references.length + videos.length === 0
      ? ['Reference audio needs a reference picture or video beside it']
      : []),
    ...(referenced && !state.ref2va ? ['MiniMax H3 Ref2VA is not installed in Studio'] : []),
    ...(videos.length + audios.length > 0 && !state.ref_media ? ['Studio takes no reference videos or audio here'] : []),
    ...over(references.length, state.reference_limit, 'reference pictures'),
    ...over(videos.length, state.reference_video_limit, 'reference videos'),
    ...over(audios.length, state.reference_audio_limit, 'reference audio clips'),
    ...over(references.length + videos.length + audios.length, state.reference_total, 'references in all'),
    ...lookProblems(looks, caps, { first: image !== undefined, last: last !== undefined, references: references.length + videos.length + audios.length }),
  ];
  const { params, ranges } = nodeOptions('video', caps, false, node.params);
  const values = {
    aspect: choose(node, 'aspect', params['aspect']),
    megapixels: choose(node, 'megapixels', params['megapixels']),
    quality: choose(node, 'quality', params['quality']),
    seconds: choose(node, 'seconds', params['seconds']),
    steps: rangeValue(node, 'steps', ranges['steps']),
    seed: seedOf(node),
  };
  return settle(values, errors, ({ aspect, megapixels, steps, ...chosen }) => ({
    kind: 'video',
    params: {
      prompt,
      ...chosen,
      preset: 'custom',
      ...videoSize(String(aspect), Number(megapixels)),
      ...(steps === undefined ? {} : { steps }),
      ...(looks.length > 0 ? { loras: lorasParam(looks, caps) } : {}),
      preview: true,
      ...(image === undefined ? {} : { image }),
      ...(last === undefined ? {} : { last_image: last }),
      ...(references.length > 0 ? { references } : {}),
      ...(videos.length > 0 ? { reference_videos: videos } : {}),
      // The videos' own sound is a reference too, numbered before the audio clips (see mentions.ts).
      ...(videos.length > 0 && node.params['reference_video_sound'] === true ? { reference_video_sound: true } : {}),
      ...(audios.length > 0 ? { reference_audios: audios } : {}),
    },
  }));
};
