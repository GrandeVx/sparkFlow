import { h3ImageModel, nodeOptions, paramValue, pictureSizeFits } from '../options';
import { choose, pathsOf, promptOf, seedOf, settle, type Adapter } from './shared';

// No pictures connected: a `scout` (app/server.py build(), kind "scout"), one picture at the width and height chosen.
// Pictures connected: an `edit` (app/picture_edit.py build()), the first edited and the rest drawn on beside it, at
// the picture's own size or about `resolution` pixels squared; with MiniMax H3 Image, at a width and height chosen.
// `preview: true` asks a Spark for a live preview of the passes (app/server.py preview_file()).
// Two params the library sets (its pictures are made by Image nodes, see apps/server/src/library): `count`, the
// pictures one scout makes (1 to 4, else 1), and `angle`, an edit that turns the camera to that direction with
// Studio's Multiple Angles LoRA instead of following a prompt (app/picture_edit.py build(): `angles` and the LoRA in
// `loras`, Qwen only).
export const imageAdapter: Adapter = (node, inputs, caps) => {
  const prompt = promptOf(node, inputs);
  const pictures = pathsOf(inputs, 'images');
  const editing = pictures.length > 0;
  const { params } = nodeOptions('image', caps, editing, node.params);
  const angle = editing && typeof node.params['angle'] === 'string' ? node.params['angle'] : undefined;
  const angleLora = caps.loras?.find((lora) => lora.id === caps.edit.angle_lora && lora.usable);
  const count = node.params['count'];
  const errors = [
    ...(prompt === '' && angle === undefined ? ['Write a prompt or connect a Text node'] : []),
    ...(angle !== undefined && angleLora === undefined ? ["Studio's Multiple Angles LoRA is not installed"] : []),
    ...(angle !== undefined && paramValue(node.params, 'image_model', params['image_model']) === h3ImageModel
      ? ['Turning the camera takes Qwen 2.1 Turbo']
      : []),
    ...(angle !== undefined && !caps.edit.directions?.some((one) => one.id === angle) ? [`Studio turns the camera to no ${angle} view`] : []),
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
        ...(angle === undefined || angleLora === undefined
          ? { prompt }
          : { angles: [{ direction: angle, height: 'eye', close: false }], loras: [{ id: angleLora.id, strength: angleLora.strength }] }),
        // Qwen 2.1 Full is Qwen with the base model, as Studio's own edit page sends it; app/picture_edit.py build()
        // takes this and `image_model: "qwen-full"` alike.
        ...(image_model === 'qwen-full' ? { image_model: 'qwen', base: true } : { image_model }),
        // MiniMax H3 Image takes its size as width and height (see nodeOptions); Qwen its own or about `resolution`.
        // With none, Studio follows the first picture's size (a portrait stays a portrait).
        ...(image_model === h3ImageModel
          ? size === 'source'
            ? {}
            : { width: Number(String(size).split('x')[0]), height: Number(String(size).split('x')[1]) }
          : size === 'source'
            ? { size }
            : { size: 'model', resolution: size }),
        seed,
        preview: true,
      },
    }));
  }
  // Studio's rule for a scout's size, checked again here: what is offered already keeps it.
  const [width = 0, height = 0] = String(values.size).split('x').map(Number);
  const fits = typeof values.image_model !== 'string' || typeof values.size !== 'string' || pictureSizeFits(values.image_model, width, height);
  const sized = fits ? errors : [...errors, `${values.image_model} does not make ${width} × ${height} pictures`];
  return settle(values, sized, ({ image_model, seed }) => ({
    kind: 'scout',
    params: {
      prompt,
      count: typeof count === 'number' && Number.isInteger(count) && count >= 1 && count <= 4 ? count : 1,
      width,
      height,
      image_model,
      seed,
      preview: true,
    },
  }));
};
