import { nodeOptions } from '../options';
import { choose, pathsOf, promptOf, seedOf, settle, type Adapter } from './shared';

// No pictures connected: a `scout` (app/server.py build(), kind "scout"), one picture at the width and height chosen.
// Pictures connected: an `edit` (app/picture_edit.py build()), the first edited and the rest drawn on beside it, at
// the picture's own size or about `resolution` pixels squared.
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
  const values = {
    image_model: choose(node, 'image_model', params['image_model']),
    size: choose(node, 'size', params['size']),
    seed: seedOf(node),
  };
  if (editing) {
    const [image, ...images] = pictures;
    return settle(values, errors, ({ image_model, size, seed }) => ({
      kind: 'edit',
      params: {
        image: image ?? '',
        images,
        prompt,
        // Qwen 2.1 Full is Qwen with the base model, as Studio's own edit page sends it; app/picture_edit.py build()
        // takes this and `image_model: "qwen-full"` alike.
        ...(image_model === 'qwen-full' ? { image_model: 'qwen', base: true } : { image_model }),
        ...(size === 'source' ? { size } : { size: 'model', resolution: size }),
        seed,
        preview: true,
      },
    }));
  }
  return settle(values, errors, ({ image_model, size, seed }) => {
    const [width, height] = String(size).split('x').map(Number);
    return { kind: 'scout', params: { prompt, count: 1, width: width ?? 0, height: height ?? 0, image_model, seed, preview: true } };
  });
};
