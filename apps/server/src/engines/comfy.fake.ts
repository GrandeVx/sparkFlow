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
  // `atomic`: it has `POST /api/jobs/{id}/cancel` (an older one answers 404); `cancelFails`: that cancel answers 500;
  // `holdSubmits`: a submit's answer is lost, and the run reaches the queue only on `arrive()`; `startsOnDelete`: a
  // pending run starts just before it would be taken out of the queue; `endless`: a clip download never ends;
  // `uploadFails`: an upload answers 500.
  const state = { up: true, ignoreId: false, atomic: true, cancelFails: false, holdSubmits: false, startsOnDelete: null as string | null, endless: false, uploadFails: false };
  // The files in its input folder, by name.
  let inputs: Record<string, string> = {};
  let held: Run[] = [];
  const calls: { method: string; path: string; body: unknown }[] = [];
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const item = (run: Run) => [run.number, run.id, run.prompt, {}, ['10']];
  const end = (run: Run, entry: Record<string, unknown>) => {
    running = running.filter((one) => one.id !== run.id);
    history = { ...history, [run.id]: { prompt: item(run), ...entry } };
  };
  const interrupt = (run: Run) =>
    end(run, { outputs: {}, status: { status_str: 'error', completed: false, messages: [['execution_start', {}], ['execution_interrupted', { node_id: '8' }]] } });

  const fetchFn: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    calls.push({ method, path: `${url.pathname}${url.search}`, body });
    if (!state.up) throw new TypeError('fetch failed');
    const route = `${method} ${url.pathname}`;
    if (route === 'GET /system_stats') return json({ system: {} });
    if (route === 'POST /upload/image') {
      if (state.uploadFails) return json({ error: 'boom' }, 500);
      const file = init?.body instanceof FormData ? init.body.get('image') : null;
      if (!(file instanceof File)) return new Response('', { status: 400 });
      const content = await file.text();
      inputs = { ...inputs, [file.name]: content };
      return json({ name: file.name, subfolder: '', type: 'input' });
    }
    if (route === 'POST /prompt') {
      const sent = body as { prompt: Run['prompt']; prompt_id: string };
      if (sent.prompt['2']?.inputs['text'] === 'refuse me') {
        return json({ error: { type: 'prompt_outputs_failed_validation', message: 'Prompt outputs failed validation', details: '' }, node_errors: { '8': { class_type: 'KSampler', errors: [{ message: 'Value not in list', details: "sampler_name: 'eulr'" }] } } }, 400);
      }
      const id = state.ignoreId ? 'their-own-id' : sent.prompt_id;
      if (state.holdSubmits) {
        held = [...held, { number: number++, id, prompt: sent.prompt }];
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      }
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
      running.filter((one) => id === undefined || one.id === id).forEach(interrupt);
      return json({});
    }
    if (route === 'POST /queue') {
      const gone = (body as { delete?: string[] }).delete ?? [];
      const starting = pending.find((one) => one.id === state.startsOnDelete);
      if (starting !== undefined) {
        pending = pending.filter((one) => one !== starting);
        running = [...running, starting];
      }
      pending = pending.filter((one) => !gone.includes(one.id));
      return json({});
    }
    const cancelled = /^\/api\/jobs\/([^/]+)\/cancel$/.exec(url.pathname);
    if (method === 'POST' && cancelled !== null && state.atomic) {
      if (state.cancelFails) return json({ error: 'boom' }, 500);
      const id = decodeURIComponent(cancelled[1] ?? '');
      const run = running.find((one) => one.id === id);
      if (run !== undefined) interrupt(run);
      const waiting = pending.some((one) => one.id === id);
      pending = pending.filter((one) => one.id !== id);
      return json({ cancelled: run !== undefined || waiting });
    }
    if (route === 'GET /view') {
      const name = url.searchParams.get('filename') ?? '';
      if (!name.startsWith('spark-flow_')) return new Response('not found', { status: 404 });
      // `endless`: a clip that never ends, sent without a length.
      return new Response(state.endless ? new ReadableStream({ pull: (out) => out.enqueue(new Uint8Array(1024)) }) : `mp4:${name}`, { headers: { 'content-type': 'video/mp4' } });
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
    inputs: () => inputs,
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
    // The runs whose submit answer was lost reach the queue.
    arrive() {
      pending = [...pending, ...held];
      held = [];
    },
    // ComfyUI keeps its queue and history in memory: a restart forgets them.
    restart: () => {
      running = [];
      pending = [];
      history = {};
    },
  };
}
