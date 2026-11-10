import { nodeOptions } from '../options';
import { choose, pathsOf, promptOf, seedOf, settle, type Adapter } from './shared';

// A `video` job (app/server.py build() and references()): text to video, from a first and/or last frame, or from
// references (MiniMax H3 Ref2VA). Studio refuses references with a first or last frame, and reference audio alone.
export const videoAdapter: Adapter = (node, inputs, caps) => {
  const { state } = caps;
  const prompt = promptOf(node, inputs);
  const [image] = pathsOf(inputs, 'first');
  const [last] = pathsOf(inputs, 'last');
  const references = pathsOf(inputs, 'refs');
  const videos = pathsOf(inputs, 'refVideos');
  const audios = pathsOf(inputs, 'refAudios');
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
  ];
  const { params } = nodeOptions('video', caps);
  const values = {
    preset: choose(node, 'preset', params['preset']),
    quality: choose(node, 'quality', params['quality']),
    seconds: choose(node, 'seconds', params['seconds']),
    seed: seedOf(node),
  };
  return settle(values, errors, (chosen) => ({
    kind: 'video',
    params: {
      prompt,
      ...chosen,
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
