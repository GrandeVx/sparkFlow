import { telaParamsSchema } from '@spark-flow/core';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createLatentStore } from '../latents/store';
import { buildTelaArgs, classifyCheckpoint, createTelaRunner, parseTelaProgressLine, pickCheckpoint } from './tela';

describe('tela server engine', () => {
  const temps: string[] = [];
  afterEach(async () => {
    await Promise.all(temps.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  const makeDir = async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'spark-tela-'));
    temps.push(dir);
    return dir;
  };

  it('classifies checkpoints by precision and kind', () => {
    expect(classifyCheckpoint('minimax-h3-fl2va-int4.safetensors')).toEqual({ quant: 'w4a8', kind: 'fl2va' });
    expect(classifyCheckpoint('minimax_h3_fl2va_pruned_int8_convrot.safetensors')).toEqual({ quant: 'int8', kind: 'fl2va' });
    expect(classifyCheckpoint('minimax_h3_fl2va_pruned_bf16.safetensors')).toEqual({ quant: 'bf16', kind: 'fl2va' });
    expect(classifyCheckpoint('minimax-h3-image-int4.safetensors')).toEqual({ quant: 'w4a8', kind: 'image' });
  });

  it('picks the best matching checkpoint for mode and quant', () => {
    const list = [
      { file: 'minimax-h3-fl2va-int4.safetensors', path: '/m/fl2va-int4.safetensors', sizeBytes: 10, quant: 'w4a8' as const, kind: 'fl2va' as const },
      { file: 'minimax-h3-image-int4.safetensors', path: '/m/image-int4.safetensors', sizeBytes: 10, quant: 'w4a8' as const, kind: 'image' as const },
    ];
    expect(pickCheckpoint(list, 'video', 'w4a8')?.file).toBe('minimax-h3-fl2va-int4.safetensors');
    expect(pickCheckpoint(list, 'image', 'w4a8')?.file).toBe('minimax-h3-image-int4.safetensors');
  });

  it('builds CLI args for Draft (--knots + --save-x0) and Refine (--steps + --resume-x0 + --resume-t)', () => {
    const draft = telaParamsSchema.parse({
      mode: 'video',
      prompt: 'Ocean waves',
      width: 1280,
      height: 768,
      frames: 124,
      steps: 8,
      seed: 42,
      quant: 'w4a8',
      draft: true,
    });
    const draftArgs = buildTelaArgs(draft, {
      modelsDir: '/models',
      checkpointPath: '/models/fl2va.safetensors',
      outputPath: '/out/clip.mp4',
      hasInt8VideoVae: true,
      saveX0Path: '/latents/d1/x0.safetensors',
    });
    expect(draftArgs).toContain('--knots');
    expect(draftArgs).toContain('--save-x0');
    expect(draftArgs).toContain('/latents/d1/x0.safetensors');
    expect(draftArgs).toContain('--video-vae');

    const refine = telaParamsSchema.parse({
      mode: 'video',
      prompt: 'Ocean waves',
      width: 1280,
      height: 768,
      frames: 124,
      steps: 25,
      seed: 42,
      quant: 'w4a8',
      draft: false,
      refine: { draftId: 'd1', resumeT: 0.2, targetQuant: 'w4a8' },
    });
    const refineArgs = buildTelaArgs(refine, {
      modelsDir: '/models',
      checkpointPath: '/models/fl2va.safetensors',
      outputPath: '/out/refined.mp4',
      hasInt8VideoVae: true,
      resumeX0Path: '/latents/d1/x0.safetensors',
    });
    expect(refineArgs).toContain('--steps');
    expect(refineArgs).toContain('25');
    expect(refineArgs).toContain('--resume-x0');
    expect(refineArgs).toContain('--resume-t');
    expect(refineArgs).toContain('0.2');
  });

  it('parses step progress lines from Tela output', () => {
    expect(parseTelaProgressLine('[dit] step 3/8 (16.4 s)', 'Drafting')).toEqual({ stage: 'Drafting', at: 3, of: 8 });
    expect(parseTelaProgressLine('unrelated log line', 'Drafting')).toBeNull();
  });

  it('detects binary/checkpoints and runs a mocked Tela render with progress tracking', async () => {
    const dir = await makeDir();
    const bin = path.join(dir, 'h3');
    await writeFile(bin, '#!/bin/sh\nexit 0\n');
    await chmod(bin, 0o755);
    const modelsDir = path.join(dir, 'models');
    await mkdir(path.join(modelsDir, 'diffusion_models'), { recursive: true });
    await writeFile(path.join(modelsDir, 'diffusion_models', 'minimax-h3-fl2va-int4.safetensors'), Buffer.alloc(64));
    const mediaDir = path.join(dir, 'media');
    const latents = createLatentStore({ dir: path.join(dir, 'latents'), capBytes: 100 * 1024 ** 2, freeBytes: async () => 50 * 1024 ** 3 });

    let seenProgress: { at: number; of: number } | undefined;
    const runner = createTelaRunner({
      binary: bin,
      modelsDir,
      packagesModelsDir: path.join(dir, 'pkg-models'),
      mediaDir,
      latents,
      exec: async (_b, args, onLine) => {
        onLine('step 4/8');
        seenProgress = runner.progress('job-1');
        const outIdx = args.indexOf('-o');
        await writeFile(args[outIdx + 1]!, Buffer.from('mp4'));
        const x0Idx = args.indexOf('--save-x0');
        if (x0Idx !== -1) await writeFile(args[x0Idx + 1]!, Buffer.alloc(128));
        return { code: 0, stderr: '' };
      },
    });

    const status = await runner.detect();
    expect(status.available).toBe(true);
    expect(status.checkpoints).toHaveLength(1);

    const prepared = await latents.prepare('draft-1');
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;

    const result = await runner.render(
      'job-1',
      telaParamsSchema.parse({
        mode: 'video',
        prompt: 'A glowing forest',
        width: 1280,
        height: 768,
        frames: 124,
        steps: 8,
        seed: 12,
        quant: 'w4a8',
        draft: true,
      }),
      { saveX0Path: prepared.file },
    );
    expect(seenProgress).toEqual({ stage: 'Drafting (W4A8)', at: 4, of: 8 });
    expect(result.mediaPath).toMatch(/^@media\/tela-[0-9a-f]+\.mp4$/);
    expect(result.latentBytes).toBe(128);
    expect(runner.progress('job-1')).toBeUndefined();
  });
});
