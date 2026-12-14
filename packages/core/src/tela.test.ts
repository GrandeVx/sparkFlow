import { describe, expect, it } from 'vitest';
import type { FlowNode } from './flow';
import {
  buildTelaImageRequest,
  buildTelaRefineRequest,
  buildTelaVideoRequest,
  isTelaImageNode,
  isTelaVideoNode,
  TELA_IMAGE_ENGINE,
  TELA_VIDEO_ENGINE,
  telaImageOptions,
  telaKnots,
  telaParamsSchema,
  telaVideoOptions,
} from './tela';

const baseNode = (type: FlowNode['type'], params: FlowNode['params']): FlowNode => ({
  id: 'n1',
  type,
  name: 'Test',
  position: { x: 0, y: 0 },
  prompt: 'A neon-lit street in the rain',
  params,
  generations: [],
});

describe('tela core helpers', () => {
  it('computes shifted flow-matching sigma knots from 1 down to 0', () => {
    const knots = telaKnots(8, 6).split(',').map(Number);
    expect(knots).toHaveLength(9);
    expect(knots[0]).toBe(1);
    expect(knots[8]).toBe(0);
    // Monotonically decreasing and shifted upward (> linear 0.5 at midpoint)
    for (let i = 1; i < knots.length; i++) expect(knots[i]!).toBeLessThan(knots[i - 1]!);
    expect(knots[4]!).toBeCloseTo(6 / 7, 5);
  });

  it('detects tela video and image nodes', () => {
    expect(isTelaVideoNode({ quality: TELA_VIDEO_ENGINE })).toBe(true);
    expect(isTelaVideoNode({ quality: 'fh8' })).toBe(false);
    expect(isTelaImageNode({ image_model: TELA_IMAGE_ENGINE })).toBe(true);
    expect(isTelaImageNode({ image_model: 'qwen' })).toBe(false);
  });

  it('builds a valid Draft video request with defaults', () => {
    const node = baseNode('video', { quality: TELA_VIDEO_ENGINE, seed: 42 });
    const built = buildTelaVideoRequest(node, {}, 'draft-1');
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.request.target).toBe('tela');
    expect(built.request.kind).toBe('video');
    const parsed = telaParamsSchema.parse(built.request.params);
    expect(parsed.mode).toBe('video');
    expect(parsed.draft).toBe(true);
    expect(parsed.draftId).toBe('draft-1');
    expect(parsed.quant).toBe('w4a8');
    expect(parsed.steps).toBe(8);
    expect(parsed.width).toBe(1280);
    expect(parsed.height).toBe(768);
    expect(parsed.frames).toBe(124);
    expect(parsed.seed).toBe(42);
  });

  it('builds a direct full video render when tela_mode is full', () => {
    const node = baseNode('video', {
      quality: TELA_VIDEO_ENGINE,
      tela_mode: 'full',
      tela_quant: 'int8',
      preset: '768x1280',
      seconds: 3,
      seed: 99,
    });
    const built = buildTelaVideoRequest(node, {});
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const parsed = telaParamsSchema.parse(built.request.params);
    expect(parsed.draft).toBe(false);
    expect(parsed.quant).toBe('int8');
    expect(parsed.steps).toBe(25);
    expect(parsed.width).toBe(768);
    expect(parsed.height).toBe(1280);
    expect(parsed.frames).toBe(73);
  });

  it('rejects empty prompts', () => {
    const node = { ...baseNode('video', { quality: TELA_VIDEO_ENGINE }), prompt: '   ' };
    const built = buildTelaVideoRequest(node, {});
    expect(built.ok).toBe(false);
  });

  it('builds an H3 Image request on Tela', () => {
    const node = { ...baseNode('image', { image_model: TELA_IMAGE_ENGINE, size: '1024x1024', seed: 7 }), prompt: 'A red fox in snow' };
    const built = buildTelaImageRequest(node, {});
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const parsed = telaParamsSchema.parse(built.request.params);
    expect(parsed.mode).toBe('image');
    expect(parsed.frames).toBe(1);
    expect(parsed.audio).toBe('none');
    expect(parsed.width).toBe(1024);
    expect(parsed.height).toBe(1024);
  });

  it('builds a Calibrated Re-Noising refine request from a draft session', () => {
    const req = buildTelaRefineRequest(
      {
        id: 'draft-abc',
        prompt: 'Original prompt',
        seed: 7701,
        width: 768,
        height: 1280,
        frames: 124,
        shiftVideo: 6,
        shiftAudio: 3,
        audio: 'generate',
      },
      { draftId: 'draft-abc', resumeT: 0.2, targetQuant: 'w4a8', totalSteps: 25 },
    );
    expect(req.target).toBe('tela');
    const parsed = telaParamsSchema.parse(req.params);
    expect(parsed.draft).toBe(false);
    expect(parsed.refine).toEqual({ draftId: 'draft-abc', resumeT: 0.2, targetQuant: 'w4a8' });
    expect(parsed.steps).toBe(25);
    expect(parsed.seed).toBe(7701);
  });

  it('exposes video and image options for ParamsBar', () => {
    expect(telaVideoOptions({ tela_mode: 'draft' }).ranges['steps']?.default).toBe(8);
    expect(telaVideoOptions({ tela_mode: 'full' }).ranges['steps']?.default).toBe(25);
    expect(telaImageOptions().params['image_model']?.default).toBe(TELA_IMAGE_ENGINE);
  });
});
