import { spawn } from 'node:child_process';

export type CommandResult = { code: number | null; timedOut: boolean; output: string };
// Runs `argv` as it is, without a shell, until it exits, `timeoutMs` passes or `signal` aborts (then it is killed).
// Rejects only when it cannot be started at all.
export type CommandRunner = (argv: readonly string[], timeoutMs: number, signal: AbortSignal) => Promise<CommandResult>;

// What a command prints is kept for our log, its last 16 KB.
const keep = 16 * 1024;

export const runCommand: CommandRunner = (argv, timeoutMs, signal) =>
  new Promise((resolve, reject) => {
    const [program, ...args] = argv;
    if (program === undefined) return reject(new Error('An empty command'));
    const timeout = AbortSignal.timeout(timeoutMs);
    const child = spawn(program, args, { shell: false, stdio: ['ignore', 'pipe', 'pipe'], signal: AbortSignal.any([signal, timeout]) });
    let output = '';
    const take = (chunk: Buffer) => (output = (output + chunk.toString('utf8')).slice(-keep));
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    child.on('error', (error) => {
      // A kill by the signal also reports an AbortError; the close that follows reports the end.
      if (error.name !== 'AbortError') reject(error);
    });
    child.on('close', (code) => resolve({ code, timedOut: timeout.aborted, output }));
  });
