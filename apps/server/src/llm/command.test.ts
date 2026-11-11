import { afterEach, describe, expect, it } from 'vitest';
import { commandRunner } from './command';

// Harmless local commands only.
const run = commandRunner(300);
const never = new AbortController().signal;

afterEach(() => {
  delete process.env['SPARK_FLOW_TEST_SECRET'];
});

describe('runCommand', () => {
  it('returns the exit code and what the command printed', async () => {
    expect(await run(['/bin/sh', '-c', 'echo out; echo err >&2; exit 3'], 5000, never)).toEqual({
      code: 3,
      timedOut: false,
      output: 'out\nerr\n',
    });
  });

  it('settles when the command exits, even while a background child holds its output', async () => {
    const started = Date.now();
    const result = await run(['/bin/sh', '-c', 'sleep 6 & exit 0'], 20_000, never);
    expect(result.code).toBe(0);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('kills a command at its timeout, with SIGKILL when it ignores SIGTERM', async () => {
    const started = Date.now();
    const result = await run(['/bin/sh', '-c', 'trap "" TERM; while :; do sleep 0.05; done'], 200, never);
    expect(result).toMatchObject({ code: null, timedOut: true });
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('kills a command when aborted', async () => {
    const controller = new AbortController();
    const running = run(['/bin/sleep', '30'], 20_000, controller.signal);
    controller.abort();
    expect(await running).toMatchObject({ code: null, timedOut: false });
  });

  it("runs in / with a fixed environment, never the server's", async () => {
    process.env['SPARK_FLOW_TEST_SECRET'] = 'leak';
    const env = await run(['/usr/bin/env'], 5000, never);
    expect(env.output.trim().split('\n').toSorted()).toEqual(['LANG=C.UTF-8', 'PATH=/usr/sbin:/usr/bin:/sbin:/bin']);
    expect((await run(['/bin/pwd'], 5000, never)).output).toBe('/\n');
  });

  it('rejects a program that cannot be run', async () => {
    await expect(run(['/nonexistent/program'], 5000, never)).rejects.toThrow(/ENOENT/);
  });
});
