import type { Flow } from '@spark-flow/core';
import { flow, node, okGeneration } from '@spark-flow/core/fixtures';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextRequest, useCanvas } from '../canvas/store';
import { saveNow } from '../flow/autosave';
import { runNode, useRuns } from './runs';

const pending = { jobId: 'job-1', request: { kind: 'scout', params: {} }, submittedAt: '2026-11-10T10:00:00.000Z' };
const stored = flow([node('i', 'image', { prompt: 'a fox', selected: 'g1', generations: [okGeneration('g1', [{ type: 'image', path: 'scouts/1.png' }])] })]);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const imageNode = () => useCanvas.getState().nodes.find((one) => one.id === 'i');

type Call = { method: string; url: string; body: unknown };
let calls: Call[] = [];

// A server that answers a save with `onSave`, a run with 202, and a read with what it stores.
function serve(onSave: (sent: Flow) => Response) {
  let current: Flow = stored;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const body: unknown = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    calls = [...calls, { method, url, body }];
    if (method === 'PUT') {
      const answer = onSave(body as Flow);
      if (answer.ok) current = { ...(body as Flow), rev: current.rev + 1 };
      return answer;
    }
    if (method === 'POST') {
      current = { ...current, nodes: current.nodes.map((one) => ({ ...one, pendingJob: pending })) };
      return json({ job: 'job-1' }, 202);
    }
    return json(current);
  });
}

beforeEach(() => {
  calls = [];
  useCanvas.getState().load(stored);
  useRuns.setState({ starting: {}, errors: {}, viewing: {}, stale: false });
});
afterEach(() => vi.unstubAllGlobals());

describe('runNode', () => {
  it('saves what is on screen, runs, then reads the job back; the output choice clears once the run is taken', async () => {
    serve((sent) => json({ ...sent, rev: sent.rev + 1 }));
    useCanvas.getState().updateNode('i', { prompt: 'a cat' });
    await runNode('i');
    expect(calls.map(({ method, url }) => `${method} ${url}`)).toEqual([
      'PUT /app-api/flows/f1',
      'POST /app-api/flows/f1/nodes/i/run',
      'GET /app-api/flows/f1',
    ]);
    expect((calls[0]?.body as Flow).nodes[0]?.prompt).toBe('a cat');
    expect(imageNode()?.data).toMatchObject({ prompt: 'a cat', selected: undefined, pendingJob: pending });
    expect(useRuns.getState()).toMatchObject({ starting: {}, errors: {} });
  });

  it('refuses to run after a save conflict, shows the other copy and keeps the output choice', async () => {
    const theirs = { ...stored, rev: 4, name: 'Changed elsewhere' };
    serve(() => json({ error: 'conflict', flow: theirs }, 409));
    useCanvas.getState().updateNode('i', { prompt: 'a cat' });
    await runNode('i');
    expect(calls.map(({ method }) => method)).toEqual(['PUT', 'GET']);
    expect(useCanvas.getState().meta?.name).toBe('Changed elsewhere');
    expect(imageNode()?.data.selected).toBe('g1');
    expect(useRuns.getState().errors['i']).toMatch(/changed in another window/);
  });
});

describe('runNode while a save is on its way', () => {
  it('refuses to run when that save meets a conflict, though its own save then has nothing to send', async () => {
    const theirs = { ...stored, rev: 4, name: 'Changed elsewhere' };
    let answer: (response: Response) => void = () => {};
    serve(() => json({}));
    const served = globalThis.fetch;
    vi.stubGlobal('fetch', (url: string, init: RequestInit = {}) =>
      init.method === 'PUT'
        ? new Promise<Response>((resolve) => {
            calls = [...calls, { method: 'PUT', url, body: undefined }];
            answer = resolve;
          })
        : served(url, init),
    );
    useCanvas.getState().updateNode('i', { prompt: 'a cat' });
    const inFlight = saveNow();
    const run = runNode('i');
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    answer(json({ error: 'conflict', flow: theirs }, 409));
    await Promise.all([inFlight, run]);
    expect(calls.map(({ method }) => method)).toEqual(['PUT', 'GET']);
    expect(useCanvas.getState().meta?.name).toBe('Changed elsewhere');
    expect(useRuns.getState().errors['i']).toMatch(/changed in another window/);
  });
});

describe('server answers out of order', () => {
  it('keeps the runner fields of the newest answer', () => {
    const running = { ...stored, nodes: stored.nodes.map((one) => ({ ...one, pendingJob: pending })) };
    const older = nextRequest();
    const newer = nextRequest();
    useCanvas.getState().synced(running, newer);
    useCanvas.getState().synced(stored, older);
    expect(imageNode()?.data.pendingJob).toEqual(pending);
    // A save's rev is taken even when its runner fields are older.
    useCanvas.getState().saved({ ...stored, rev: 7 }, 'key', older);
    expect(useCanvas.getState().meta?.rev).toBe(7);
    expect(imageNode()?.data.pendingJob).toEqual(pending);
  });
});
