import type { FlowNode } from './flow';

// Lip sync on an LTX engine: a Video node with an audio connected makes the mouth follow it. On unless the node turns
// it off (`params.lipSync === false`): an audio drives an LTX clip mostly as a voice or a song to be sung.
export const lipSyncOn = (params: FlowNode['params'], audio: boolean) => audio && params['lipSync'] !== false;

// Its guidance: video CFG and LTXVModalityGuidance's scale (ltx.ts guided), Lightricks' recipe for LTX-2.3.
export const ltxLipSync = { cfg: 3, modality: 3 } as const;
// The longest audio it takes in one clip: Lightricks advise 10 to 15 s per chunk for the mouth to keep up.
export const ltxLipSyncSeconds = 15;

// The line added to the prompt, after a blank line, so the model is told to sing or speak the audio.
export const ltxLipSyncLine = 'The person in the shot lip-syncs the vocals of the audio: the mouth shapes every word in time with the singing or speech.';
export const withLipSyncLine = (prompt: string) => `${prompt}\n\n${ltxLipSyncLine}`;

// ffmpeg's arguments (argv, no shell) to find the silence at the start of the sound `file`: silencedetect's report of
// its first 10 s, under -35 dB for at least 0.1 s, on ffmpeg's output (leadingSilence reads it).
export function silenceArgs(file: string): string[] {
  return ['ffmpeg', '-hide_banner', '-nostdin', '-nostats', '-v', 'info', '-t', '10', '-protocol_whitelist', 'file', '-i', file, '-af', 'silencedetect=noise=-35dB:d=0.1', '-vn', '-f', 'null', '-'];
}

// The seconds of silence at the start of a sound from silencedetect's report, less 0.05 s so the first word's attack is
// kept; 0 when the sound starts at once. Rounded to the millisecond.
export function leadingSilence(output: string): number {
  const start = /silence_start: (-?[\d.]+)/.exec(output);
  const end = /silence_end: ([\d.]+)/.exec(output);
  if (start?.[1] === undefined || end?.[1] === undefined || Number(start[1]) > 0.01) return 0;
  return Math.max(0, Math.round((Number(end[1]) - 0.05) * 1000) / 1000);
}

// ffmpeg's arguments for the sound `file` from `start` s to its end, as 16-bit PCM at its own rate into `output` (a .wav).
export function soundFromArgs(file: string, start: number, output: string): string[] {
  return ['ffmpeg', '-hide_banner', '-nostdin', '-v', 'error', '-y', '-ss', String(start), '-protocol_whitelist', 'file', '-i', file, '-map', '0:a:0', '-c:a', 'pcm_s16le', output];
}
