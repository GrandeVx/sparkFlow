import { nodeOptions, upscaleMethods } from '../options';
import { choose, defined, pathsOf, rangeValue, settle, type Adapter } from './shared';

// An `upscale` job (app/actions.py build(), on the Spark) of the connected clip. ReCaVSR: 2x or 4x with a colour fix;
// its worker refuses an output over 5120 × 2880 (raised on the Spark on 2026-11-12 after a measured 4x of 1280 × 704) with a message saying to use 2x, which reaches the node as the job's
// error (we do not know a clip's pixel size before it runs). H3: to one of Studio's sizes in megapixels, with a
// re-draw strength sent where the node sets one.
export const upscaleAdapter: Adapter = (node, inputs, caps) => {
  const [video] = pathsOf(inputs, 'video');
  const { params, ranges } = nodeOptions('upscale', caps, false, node.params);
  // No method ready: Studio's reason, or that its actions could not be read.
  const why = upscaleMethods(caps).map((method) => method.why).find(Boolean) ?? 'Studio cannot upscale here';
  const errors = [
    ...(video === undefined ? ['Connect a video to upscale'] : []),
    ...(params['backend']?.default == null ? [why] : []),
  ];
  if (errors.length > 0) return { ok: false, errors };
  const backend = choose(node, 'backend', params['backend']);
  if (backend === 'recavsr') {
    const values = { scale: choose(node, 'scale', params['scale']), color_fix: choose(node, 'color_fix', params['color_fix']) };
    return settle(values, errors, (chosen) => ({ kind: 'upscale', params: { video: video ?? '', backend, ...chosen } }));
  }
  const values = { backend, megapixels: choose(node, 'megapixels', params['megapixels']), denoise: rangeValue(node, 'denoise', ranges['denoise']) };
  return settle(values, errors, ({ denoise, ...chosen }) => ({
    kind: 'upscale',
    params: { video: video ?? '', ...chosen, ...defined({ denoise }) },
  }));
};
