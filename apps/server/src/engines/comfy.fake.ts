// A ComfyUI for tests, behind a fetch function: a queue, a history and saved files in memory, moved on by the test.
// Nothing here reaches a real one.
import type { VideoEngine } from '@spark-flow/core';

type Run = { number: number; id: string; prompt: Record<string, { inputs: Record<string, unknown> }> };

export const ltxEngine: VideoEngine = {
  id: 'ltx25',
  label: 'LTX-2.5',
  baseUrl: 'http://ltx.test:8188',
  health: '/system_stats',
  start: ['/usr/bin/true'],
  stop: ['/usr/bin/true'],
};

export function fakeComfy() {
  let running: Run[] = [];
  let pending: Run[] = [];
  let history: Record<string, unknown> = {};
  let number = 0;
  const state = { up: true, ignoreId: false };
  const calls: { method: string; path: string; body: unknown }[] = [];
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const item = (run: Run) => [run.number, run.id, run.prompt, {}, ['10']];
  const end = (run: Run, entry: Record<string, unknown>) => {
    running = running.filter((one) => one.id !== run.id);
    history = { ...history, [run.id]: { prompt: item(run), ...entry } };
  };

  const fetchFn: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    calls.push({ method, path: `${url.pathname}${url.search}`, body });
    if (!state.up) throw new TypeError('fetch failed');
    const route = `${method} ${url.pathname}`;
    if (route === 'GET /system_stats') return json({ system: {} });
    if (route === 'POST /prompt') {
      const sent = body as { prompt: Run['prompt']; prompt_id: string };
      if (sent.prompt['2']?.inputs['text'] === 'refuse me') {
        return json({ error: { type: 'prompt_outputs_failed_validation', message: 'Prompt outputs failed validation', details: '' }, node_errors: { '8': { class_type: 'KSampler', errors: [{ message: 'Value not in list', details: "sampler_name: 'eulr'" }] } } }, 400);
      }
      const id = state.ignoreId ? 'their-own-id' : sent.prompt_id;
      pending = [...pending, { number: number++, id, prompt: sent.prompt }];
      return json({ prompt_id: id, number, node_errors: {} });
    }
    if (route === 'GET /queue') return json({ queue_running: running.map(item), queue_pending: pending.map(item) });
    if (method === 'GET' && url.pathname.startsWith('/history/')) {
      const id = decodeURIComponent(url.pathname.slice('/history/'.length));
      return json(id in history ? { [id]: history[id] } : {});
    }
    if (route === 'POST /interrupt') {
      const id = (body as { prompt_id?: string } | null)?.prompt_id;
      for (const run of running.filter((one) => id === undefined || one.id === id)) {
        end(run, { outputs: {}, status: { status_str: 'error', completed: false, messages: [['execution_start', {}], ['execution_interrupted', { node_id: '8' }]] } });
      }
      return json({});
    }
    if (route === 'POST /queue') {
      const gone = (body as { delete?: string[] }).delete ?? [];
      pending = pending.filter((one) => !gone.includes(one.id));
      return json({});
    }
    if (route === 'GET /view') {
      const name = url.searchParams.get('filename') ?? '';
      return name.startsWith('spark-flow_') ? new Response(`mp4:${name}`, { headers: { 'content-type': 'video/mp4' } }) : new Response('not found', { status: 404 });
    }
    return new Response('not found', { status: 404 });
  };

  const find = (id: string) => [...running, ...pending].find((one) => one.id === id);
  return {
    fetchFn,
    state,
    calls,
    // The ids queued, in order, and the workflow sent for each.
    queued: () => pending.map((one) => one.id),
    sent: (id: string) => find(id)?.prompt ?? (history[id] as { prompt?: unknown[] } | undefined)?.prompt?.[2],
    run(id: string) {
      const run = pending.find((one) => one.id === id);
      if (run === undefined) throw new Error(`no pending run ${id}`);
      pending = pending.filter((one) => one !== run);
      running = [...running, run];
    },
    succeed(id: string, filename = 'spark-flow_00001_.mp4') {
      const run = running.find((one) => one.id === id);
      if (run === undefined) throw new Error(`no running run ${id}`);
      end(run, { outputs: { '10': { images: [{ filename, subfolder: 'video', type: 'output' }], animated: [true] } }, status: { status_str: 'success', completed: true, messages: [['execution_success', {}]] } });
    },
    fail(id: string, message: string) {
      const run = running.find((one) => one.id === id);
      if (run === undefined) throw new Error(`no running run ${id}`);
      end(run, { outputs: {}, status: { status_str: 'error', completed: false, messages: [['execution_error', { node_id: '8', node_type: 'KSampler', exception_message: message }]] } });
    },
    // ComfyUI keeps its queue and history in memory: a restart forgets them.
    restart: () => {
      running = [];
      pending = [];
      history = {};
    },
  };
}
