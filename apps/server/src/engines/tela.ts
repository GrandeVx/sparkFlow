import {
  telaKnots,
  type TelaCheckpoint,
  type TelaParams,
  type TelaQuant,
  type TelaStatus,
} from '@spark-flow/core';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { access, constants, mkdir, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import type { LatentStore } from '../latents/store';

export type TelaProgress = {
  stage: string;
  at: number;
  of: number;
};

export type TelaRunResult = {
  mediaPath: string;
  latentBytes: number;
  durationMs: number;
};

export type TelaRunner = {
  detect(): Promise<TelaStatus>;
  progress(jobId: string): TelaProgress | undefined;
  render(
    jobId: string,
    params: TelaParams,
    options: {
      saveX0Path?: string;
      resumeX0Path?: string;
      refPaths?: readonly string[];
      signal?: AbortSignal;
    },
  ): Promise<TelaRunResult>;
};

export type TelaOptions = {
  binary?: string;
  modelsDir?: string;
  packagesModelsDir: string;
  mediaDir: string;
  latents: LatentStore;
  // Injectable process executor for unit tests.
  exec?: (
    bin: string,
    args: readonly string[],
    onLine: (line: string) => void,
    signal?: AbortSignal,
  ) => Promise<{ code: number; stderr: string }>;
};

const DEFAULT_BIN_CANDIDATES = [
  '/opt/ai/tela/native/build/sm121/h3',
  '/srv/ai/imagination-studio/h3_track_b/tela/native/build/sm121/h3',
  '/usr/local/bin/h3',
];

const DEFAULT_MODELS_CANDIDATES = [
  '/srv/ai/spark-flow/data/models/tela-h3-codecs',
  '/srv/ai/spark-flow/data/models/tela-h3',
  '/srv/ai/imagination-studio/h3_quant_study/models',
  '/srv/ai/imagination-studio/h3_track_b/models',
  '/srv/ai/imagination-studio/models/FastH3-Comfy',
];

const VIDEO_VAE_INT8 = 'minimax_h3_video_vae_int8_convrot.safetensors';

async function isExecutable(file: string): Promise<boolean> {
  return access(file, constants.X_OK).then(() => true, () => false);
}

async function isDirectory(dir: string): Promise<boolean> {
  return stat(dir).then((s) => s.isDirectory(), () => false);
}

async function isFile(file: string): Promise<boolean> {
  return stat(file).then((s) => s.isFile(), () => false);
}

export function classifyCheckpoint(file: string): { quant: TelaQuant; kind: TelaCheckpoint['kind'] } {
  const lower = file.toLowerCase();
  const quant: TelaQuant = lower.includes('int4') || lower.includes('w4a8') || lower.includes('nvfp4')
    ? 'w4a8'
    : lower.includes('int8')
      ? 'int8'
      : 'bf16';
  const kind: TelaCheckpoint['kind'] = lower.includes('image')
    ? 'image'
    : lower.includes('ref2va')
      ? 'ref2va'
      : lower.includes('fl2va') || lower.includes('fasth3')
        ? 'fl2va'
        : 'other';
  return { quant, kind };
}

async function scanCheckpointsIn(dir: string): Promise<TelaCheckpoint[]> {
  const out: TelaCheckpoint[] = [];
  const subdirs = [path.join(dir, 'diffusion_models'), path.join(dir, 'dit')];
  const seen = new Set<string>();
  for (const sub of subdirs) {
    const entries = await readdir(sub, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.name.endsWith('.safetensors')) continue;
      if (seen.has(entry.name)) continue;
      const full = path.join(sub, entry.name);
      const s = await stat(full).catch(() => null);
      if (s === null || !s.isFile()) continue;
      seen.add(entry.name);
      const { quant, kind } = classifyCheckpoint(entry.name);
      out.push({ file: entry.name, path: full, sizeBytes: s.size, quant, kind });
    }
  }
  return out;
}

export function pickCheckpoint(
  checkpoints: readonly TelaCheckpoint[],
  mode: 'video' | 'image',
  quant: TelaQuant,
): TelaCheckpoint | undefined {
  const wantedKind = mode === 'image' ? 'image' : 'fl2va';
  // 1. Exact kind + quant
  const exact = checkpoints.find((c) => c.kind === wantedKind && c.quant === quant);
  if (exact) return exact;
  // 2. Same kind, any quant (prefer w4a8 -> int8 -> bf16)
  const sameKind = checkpoints.find((c) => c.kind === wantedKind);
  if (sameKind) return sameKind;
  // 3. For video, fall back to ref2va or any non-image checkpoint
  if (mode === 'video') {
    return checkpoints.find((c) => c.kind !== 'image' && c.quant === quant) ?? checkpoints.find((c) => c.kind !== 'image');
  }
  return checkpoints[0];
}

export function buildTelaArgs(
  params: TelaParams,
  paths: {
    modelsDir: string;
    checkpointPath: string;
    outputPath: string;
    hasInt8VideoVae: boolean;
    saveX0Path?: string;
    resumeX0Path?: string;
    refPaths?: readonly string[];
  },
): string[] {
  const args: string[] = [
    'render',
    '--models',
    paths.modelsDir,
    '--checkpoint',
    paths.checkpointPath,
    '--quant',
    `dit=${params.quant}`,
    '--quant',
    'vae-dec=int8',
  ];
  if (paths.hasInt8VideoVae) {
    args.push('--video-vae', VIDEO_VAE_INT8);
  }
  args.push(
    '--lora',
    'none',
    '--sampler',
    'euler',
    '--cfg',
    '1.0',
    '--shift',
    `${params.shiftVideo}/${params.shiftAudio}`,
  );
  if (params.refine !== undefined && paths.resumeX0Path !== undefined) {
    args.push(
      '--steps',
      String(params.steps),
      '--resume-x0',
      paths.resumeX0Path,
      '--resume-t',
      String(params.refine.resumeT),
    );
  } else if (params.draft) {
    args.push('--knots', telaKnots(params.steps, params.shiftVideo));
    if (paths.saveX0Path !== undefined) {
      args.push('--save-x0', paths.saveX0Path);
    }
  } else {
    args.push('--steps', String(params.steps));
  }
  if (params.mode === 'video') {
    args.push('--spark', params.spark ? 'on' : 'off');
    if (params.spark) args.push('--spark-topk', '0.15', '--spark-warmup', '0.12');
    args.push('--step-cache', 'off');
  }
  if (params.protectAudioW4a8) {
    args.push('--protect-audio-w4a8', 'on');
  }
  for (const ref of paths.refPaths ?? []) {
    args.push('--ref', ref);
  }
  args.push(
    '--size',
    `${params.width}x${params.height}`,
    '--frames',
    String(params.frames),
    '--audio',
    params.mode === 'image' ? 'none' : params.audio,
    '--seed',
    String(params.seed),
    '--preview',
    'off',
    '--prompt',
    params.prompt,
  );
  if (params.negative !== undefined && params.negative !== '') {
    args.push('--prompt-neg', params.negative);
  }
  args.push('-o', paths.outputPath);
  return args;
}

// Parses live step progress from Tela's stderr/stdout (e.g. "step 3/8" or "denoise 4/25").
export function parseTelaProgressLine(line: string, fallbackStage: string): TelaProgress | null {
  const match = /\b(?:step|denoise)\s+(\d+)\s*\/\s*(\d+)\b/i.exec(line);
  if (match === null) return null;
  const at = Number(match[1]);
  const total = Number(match[2]);
  if (!Number.isFinite(at) || !Number.isFinite(total) || total <= 0) return null;
  return { stage: fallbackStage, at: Math.min(at, total), of: total };
}

function defaultExec(
  bin: string,
  args: readonly string[],
  onLine: (line: string) => void,
  signal?: AbortSignal,
): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, [...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    const feed = (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      for (const line of text.split(/\r?\n/)) {
        if (line.trim() !== '') onLine(line);
      }
      return text;
    };
    child.stdout.on('data', (chunk: Buffer) => {
      feed(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += feed(chunk);
      if (stderr.length > 16_000) stderr = stderr.slice(-16_000);
    });
    let killTimer: NodeJS.Timeout | undefined;
    const onAbort = () => {
      child.kill('SIGTERM');
      killTimer = setTimeout(() => child.kill('SIGKILL'), 3000);
    };
    if (signal !== undefined) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    child.on('error', (err) => {
      if (killTimer) clearTimeout(killTimer);
      signal?.removeEventListener('abort', onAbort);
      reject(err);
    });
    child.on('close', (code) => {
      if (killTimer) clearTimeout(killTimer);
      signal?.removeEventListener('abort', onAbort);
      resolve({ code: code ?? 1, stderr });
    });
  });
}

export function createTelaRunner({ binary, modelsDir, packagesModelsDir, mediaDir, latents, exec = defaultExec }: TelaOptions): TelaRunner {
  const liveProgress = new Map<string, TelaProgress>();

  async function resolveBinary(): Promise<string | null> {
    const candidates = binary ? [binary] : DEFAULT_BIN_CANDIDATES;
    for (const candidate of candidates) {
      if (await isExecutable(candidate)) return candidate;
    }
    return null;
  }

  async function resolveModelsDir(): Promise<string | null> {
    const candidates = modelsDir ? [modelsDir] : [path.join(packagesModelsDir, 'tela-h3-codecs'), ...DEFAULT_MODELS_CANDIDATES];
    for (const candidate of candidates) {
      if (await isDirectory(candidate)) return candidate;
    }
    return null;
  }

  async function collectCheckpoints(hostModelsDir: string | null): Promise<TelaCheckpoint[]> {
    const all: TelaCheckpoint[] = [];
    const seen = new Set<string>();
    const add = (items: TelaCheckpoint[]) => {
      for (const item of items) {
        if (seen.has(item.file)) continue;
        seen.add(item.file);
        all.push(item);
      }
    };
    // 1. Packages installed by Spark Flow under <DATA_DIR>/models/tela-h3-*
    const pkgFolders = await readdir(packagesModelsDir, { withFileTypes: true }).catch(() => []);
    for (const folder of pkgFolders) {
      if (!folder.isDirectory() || !folder.name.startsWith('tela-h3')) continue;
      add(await scanCheckpointsIn(path.join(packagesModelsDir, folder.name)));
    }
    // 2. Host pre-installed Tela / FastH3 models directory
    if (hostModelsDir !== null) {
      add(await scanCheckpointsIn(hostModelsDir));
    }
    return all;
  }

  async function detect(): Promise<TelaStatus> {
    const [bin, dir, latentCache] = await Promise.all([resolveBinary(), resolveModelsDir(), latents.usage()]);
    const checkpoints = await collectCheckpoints(dir);
    const codecs = {
      text: dir !== null && (await isFile(path.join(dir, 'text_encoders', 'qwen3vl_32b_minimax_h3_int8_convrot.safetensors'))),
      videoVae:
        dir !== null &&
        ((await isFile(path.join(dir, 'vae', VIDEO_VAE_INT8))) ||
          (await isFile(path.join(dir, 'vae', 'minimax_h3_video_vae_fp16.safetensors')))),
      audioVae: dir !== null && (await isFile(path.join(dir, 'vae', 'minimax_h3_audio_vae_fp32.safetensors'))),
    };
    const available = bin !== null && dir !== null && checkpoints.length > 0;
    const why =
      bin === null
        ? 'Tela binary (h3) not found on this host (set TELA_BIN)'
        : dir === null
          ? 'Tela models directory not found (set TELA_MODELS_DIR)'
          : checkpoints.length === 0
            ? 'No MiniMax-H3 checkpoints installed yet — download one in Models'
            : undefined;
    return {
      available,
      binary: bin,
      modelsDir: dir,
      checkpoints,
      codecs,
      latentCache,
      ...(why === undefined ? {} : { why }),
    };
  }

  return {
    detect,

    progress(jobId) {
      return liveProgress.get(jobId);
    },

    async render(jobId, params, { saveX0Path, resumeX0Path, refPaths, signal }) {
      const status = await detect();
      if (!status.available || status.binary === null || status.modelsDir === null) {
        throw new Error(status.why ?? 'Tela engine is not available on this host');
      }
      const checkpoint = pickCheckpoint(status.checkpoints, params.mode, params.quant);
      if (checkpoint === undefined) {
        throw new Error(`No Tela checkpoint installed for ${params.mode} (${params.quant})`);
      }
      const hasInt8VideoVae = await isFile(path.join(status.modelsDir, 'vae', VIDEO_VAE_INT8));
      await mkdir(mediaDir, { recursive: true });
      const ext = params.mode === 'image' ? 'png' : 'mp4';
      const fileName = `tela-${randomBytes(8).toString('hex')}.${ext}`;
      const outputPath = path.join(mediaDir, fileName);

      const expectedSteps = params.refine !== undefined ? Math.max(1, Math.round(params.refine.resumeT * params.steps)) : params.steps;
      const stage = params.refine !== undefined ? `Refining (${params.quant.toUpperCase()})` : params.draft ? `Drafting (${params.quant.toUpperCase()})` : `Rendering (${params.quant.toUpperCase()})`;
      liveProgress.set(jobId, { stage, at: 0, of: expectedSteps });

      const args = buildTelaArgs(params, {
        modelsDir: status.modelsDir,
        checkpointPath: checkpoint.path,
        outputPath,
        hasInt8VideoVae,
        ...(saveX0Path === undefined ? {} : { saveX0Path }),
        ...(resumeX0Path === undefined ? {} : { resumeX0Path }),
        ...(refPaths === undefined ? {} : { refPaths }),
      });

      const started = Date.now();
      try {
        const result = await exec(
          status.binary,
          args,
          (line) => {
            const parsed = parseTelaProgressLine(line, stage);
            if (parsed !== null) liveProgress.set(jobId, parsed);
          },
          signal,
        );
        if (signal?.aborted) {
          throw new Error('Cancelled');
        }
        if (result.code !== 0) {
          const tail = result.stderr.trim().split(/\r?\n/).slice(-4).join(' | ');
          throw new Error(`Tela exited with code ${result.code}${tail ? `: ${tail}` : ''}`);
        }
        const latentBytes = saveX0Path ? await stat(saveX0Path).then((s) => s.size, () => 0) : 0;
        return {
          mediaPath: `@media/${fileName}`,
          latentBytes,
          durationMs: Date.now() - started,
        };
      } finally {
        liveProgress.delete(jobId);
      }
    },
  };
}
