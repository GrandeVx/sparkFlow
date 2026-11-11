import type { FlowNode } from '../flow';
import type { ResolvedInputs } from '../inputs';
import { ltxDefaults, ltxOptions, ltxProblems } from '../ltx';
import { choose, promptOf, rangeValue, seedOf, settle, type Built } from './shared';

// A Video node's run on an LTX engine (ltx.ts), recorded as sent: text to video with sound, never a Studio job.
// `ports`: the node's connected ports; any but the prompt is refused, as are looks.
export function buildLtxRequest(node: FlowNode, inputs: ResolvedInputs, engine: { id: string; label: string }, ports: readonly string[]): Built {
  const prompt = promptOf(node, inputs);
  const { params, ranges } = ltxOptions(engine, node.params);
  const errors = [...(prompt === '' ? ['Write a prompt or connect a Text node'] : []), ...ltxProblems(engine.label, ports, (node.looks ?? []).length)];
  const negative = node.params['negative'];
  const values = {
    size: choose(node, 'size', params['size']),
    frames: choose(node, 'frames', params['frames']),
    steps: rangeValue(node, 'steps', ranges['steps']),
    cfg: rangeValue(node, 'cfg', ranges['cfg']),
    seed: seedOf(node),
  };
  return settle(values, errors, ({ size, frames, steps, cfg, seed }) => {
    const [width = 0, height = 0] = String(size).split('x').map(Number);
    return {
      kind: 'video',
      target: 'ltx',
      params: {
        engine: engine.id,
        prompt,
        negative: typeof negative === 'string' ? negative.trim() : '',
        width,
        height,
        frames: Number(frames),
        steps: steps ?? ltxDefaults.steps,
        cfg: cfg ?? ltxDefaults.cfg,
        seed,
      },
    };
  });
}
