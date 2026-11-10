import { nodeOptions } from '../options';
import { choose, pathsOf, promptOf, seedOf, settle, type Adapter } from './shared';

// No pictures connected: a `scout` (app/server.py build(), kind "scout"), one picture at the preset's start size.
// Pictures connected: an `edit` (app/picture_edit.py build()), the first edited and the rest drawn on beside it.
// `preview: true` asks a Spark for a live preview of the passes (app/server.py preview_file()).
export const imageAdapter: Adapter = (node, inputs, caps) => {
  const prompt = promptOf(node, inputs);
  const pictures = pathsOf(inputs, 'images');
  const editing = pictures.length > 0;
  const { params } = nodeOptions('image', caps, editing);
  const errors = [
    ...(prompt === '' ? ['Write a prompt or connect a Text node'] : []),
    ...(editing && !caps.edit.ready ? [caps.edit.why || 'Studio cannot edit pictures here'] : []),
    ...(pictures.length > caps.edit.pictures ? [`An edit takes at most ${caps.edit.pictures} pictures`] : []),
  ];
  const values = { image_model: choose(node, 'image_model', params['image_model']), seed: seedOf(node) };
  if (editing) {
    const [image, ...images] = pictures;
    return settle(values, errors, ({ image_model, seed }) => ({
      kind: 'edit',
      params: { image: image ?? '', images, prompt, image_model, seed, preview: true },
    }));
  }
  return settle({ ...values, preset: choose(node, 'preset', params['preset']) }, errors, ({ image_model, seed, preset }) => ({
    kind: 'scout',
    params: { prompt, count: 1, preset, image_model, seed, preview: true },
  }));
};
