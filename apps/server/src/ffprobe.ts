import type { StudioProbe } from '@spark-flow/core';
import { z } from 'zod';
import type { CommandResult, CommandRunner } from './llm/command';

// Runs `argv` and fails with a reason a node can show: missing, stopped, too slow, or ffmpeg's last lines.
export async function ran(run: CommandRunner, argv: string[], timeoutMs: number, signal: AbortSignal, what: string): Promise<CommandResult> {
  const result = await run(argv, timeoutMs, signal).catch((error: unknown) => {
    const missing = error instanceof Error && 'code' in error && error.code === 'ENOENT';
    throw new Error(missing ? `${argv[0]} is not installed on the server` : `${what} could not start`, { cause: error });
  });
  if (signal.aborted) throw new Error(`${what} was stopped`);
  if (result.timedOut) throw new Error(`${what} took longer than ${timeoutMs / 60_000} min and was stopped`);
  if (result.code !== 0) throw new Error(`${what} failed: ${lastLines(result.output) || `exit code ${result.code}`}`);
  return result;
}

// ffmpeg's last lines, in one line: what went wrong, without the whole log.
export function lastLines(output: string, count = 3): string {
  const lines = output.split('\n').map((line) => line.trim()).filter(Boolean);
  return lines.slice(-count).join(' / ').slice(-400);
}

const number = z.coerce.number().positive().optional().catch(undefined);
const probedSchema = z.object({
  format: z.looseObject({ duration: number }).catch({}),
  streams: z.array(z.looseObject({ codec_type: z.string().catch(''), width: number, height: number, duration: number })).catch([]),
});

const jsonOf = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

// What ffprobe says of a local file, in the shape of Studio's probe (core's studioProbeSchema), and the length of its
// picture alone (`picture`), which a sound may outrun by a frame. ffprobe prints nothing but its JSON (`-v quiet`):
// the runner reads its output and its errors together.
export async function ffprobe(run: CommandRunner, file: string, timeoutMs: number, signal: AbortSignal): Promise<StudioProbe & { picture: number | null }> {
  const argv = ['ffprobe', '-v', 'quiet', '-protocol_whitelist', 'file', '-print_format', 'json', '-show_entries', 'format=duration:stream=codec_type,width,height,duration', file];
  const read = probedSchema.parse(jsonOf((await ran(run, argv, timeoutMs, signal, 'Reading the file')).output));
  const video = read.streams.find((stream) => stream.codec_type === 'video');
  return {
    width: video?.width ?? null,
    height: video?.height ?? null,
    duration: read.format.duration ?? null,
    sound: read.streams.some((stream) => stream.codec_type === 'audio'),
    picture: video?.duration ?? null,
  };
}
