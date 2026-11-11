import { spawn } from 'node:child_process';

export type CommandResult = { code: number | null; timedOut: boolean; output: string };
// Runs `argv` as it is, without a shell, until it exits, `timeoutMs` passes or `signal` aborts (then it is killed).
// Rejects only when it cannot be started at all.
export type CommandRunner = (argv: readonly string[], timeoutMs: number, signal: AbortSignal) => Promise<CommandResult>;

// What a command prints is kept for our log, its last 16 KB.
const keep = 16 * 1024;
// Settles when the command itself exits, not when everything holding its output does (a background child may keep
// it open for long). A kill is SIGTERM, then SIGKILL `killAfterMs` later if it is still there. A command gets a fixed
// environment and folder, never the server's (which holds its config): only `path` as its PATH.
export function commandRunner(killAfterMs = 10_000, path = '/usr/sbin:/usr/bin:/sbin:/bin'): CommandRunner {
  const env = { PATH: path, LANG: 'C.UTF-8' };
  return (argv, timeoutMs, signal) =>
    new Promise((resolve, reject) => {
      const [program, ...args] = argv;
      if (program === undefined) return reject(new Error('An empty command'));
      const child = spawn(program, args, { shell: false, cwd: '/', env, stdio: ['ignore', 'pipe', 'pipe'] });
      let output = '';
      let timedOut = false;
      let escalate: ReturnType<typeof setTimeout> | undefined;
      const take = (chunk: Buffer) => (output = (output + chunk.toString('utf8')).slice(-keep));
      child.stdout.on('data', take);
      child.stderr.on('data', take);
      const kill = () => {
        if (child.exitCode !== null || child.signalCode !== null || escalate !== undefined) return;
        child.kill('SIGTERM');
        escalate = setTimeout(() => child.kill('SIGKILL'), killAfterMs);
      };
      const timer = setTimeout(() => {
        timedOut = true;
        kill();
      }, timeoutMs);
      signal.addEventListener('abort', kill, { once: true });
      if (signal.aborted) kill();
      const done = () => {
        clearTimeout(timer);
        clearTimeout(escalate);
        signal.removeEventListener('abort', kill);
      };
      child.on('error', (error) => {
        done();
        reject(error);
      });
      child.on('exit', (code) => {
        done();
        // What it printed just before it exited is still on its way: read one turn more, then let go of the pipes.
        setImmediate(() => {
          child.stdout.destroy();
          child.stderr.destroy();
          resolve({ code, timedOut, output });
        });
      });
    });
}

export const runCommand = commandRunner();
