import { flowSchema, type Flow } from '@spark-flow/core';
import { flow, node } from '@spark-flow/core/fixtures';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDeletion } from '../canvas/deletion';
import { useCanvas } from '../canvas/store';
import { useRuns } from '../run/runs';
import { leaveCanvas, saveNow, savesSettled, useLeftSaves } from './autosave';

const flowA = flowSchema.parse({ ...flow([node('n', 'text', { prompt: 'a fox' })], [], 'A'), name: 'Flow A' });
// A duplicate of A: the same node id.
const flowB = flowSchema.parse({ ...flow([node('n', 'text', { prompt: 'a bird' })], [], 'B'), name: 'Flow B' });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const canvas = () => useCanvas.getState();

type Put = { url: string; body: Flow; answer(response: Response | Error): void };
let puts: Put[] = [];
// A server whose answers to saves the test gives by hand; reads answer at once.
function serve() {
  vi.stubGlobal('fetch', (url: string, init: RequestInit = {}) => {
    if (init.method !== 'PUT') return Promise.resolve(json(flowA));
    return new Promise<Response>((resolve, reject) => {
      puts = [...puts, { url, body: JSON.parse(String(init.body)) as Flow, answer: (r) => (r instanceof Error ? reject(r) : resolve(r)) }];
    });
  });
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const lastPut = () => puts.at(-1);

beforeEach(() => {
  puts = [];
  serve();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  canvas().load(flowA);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useLeftSaves.setState({ saves: {} });
});

describe('leaving a canvas with changes', () => {
  it('keeps saving the flow left behind while it is offline, after another flow opens, and stores it once online', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    canvas().updateNode('n', { prompt: 'a cat' });
    leaveCanvas();
    canvas().load(flowB);
    await vi.waitFor(() => expect(puts).toHaveLength(1));
    expect(lastPut()).toMatchObject({ url: '/app-api/flows/A', body: { id: 'A', nodes: [{ prompt: 'a cat' }] } });
    lastPut()?.answer(new TypeError('Failed to fetch'));
    await vi.waitFor(() => expect(useLeftSaves.getState().saves['A']).toEqual({ name: 'Flow A', state: 'retrying' }));

    await vi.advanceTimersByTimeAsync(5000);
    expect(puts).toHaveLength(2);
    expect(lastPut()?.body).toMatchObject({ id: 'A', rev: 0, nodes: [{ prompt: 'a cat' }] });
    lastPut()?.answer(json({ ...lastPut()?.body, rev: 1 }));
    await savesSettled('A');
    expect(useLeftSaves.getState().saves).toEqual({});
    // Flow B, open meanwhile, is untouched.
    expect(canvas().meta?.id).toBe('B');
    expect(canvas().nodes[0]?.data.prompt).toBe('a bird');
  });

  it('tells the user when the server refuses the flow left behind', async () => {
    canvas().updateNode('n', { prompt: 'a cow' });
    leaveCanvas();
    canvas().load(flowB);
    await vi.waitFor(() => expect(puts).toHaveLength(1));
    lastPut()?.answer(json({ error: 'No such flow' }, 404));
    await savesSettled('A');
    expect(useLeftSaves.getState().saves['A']).toMatchObject({ state: 'failed', error: 'This flow was deleted elsewhere' });
  });
});

describe('a save answered after its flow was left', () => {
  it('does not bring a conflict copy of A, or A\'s rev, into flow B', async () => {
    canvas().updateNode('n', { prompt: 'a cat' });
    const saving = saveNow();
    await vi.waitFor(() => expect(puts).toHaveLength(1));
    canvas().load(flowB);
    lastPut()?.answer(json({ error: 'conflict', flow: { ...flowA, rev: 4, name: 'Changed elsewhere' } }, 409));
    await saving;
    expect(canvas().meta).toMatchObject({ id: 'B', name: 'Flow B', rev: 0 });
    expect(canvas().nodes[0]?.data.prompt).toBe('a bird');

    canvas().updateNode('n', { prompt: 'a dog' });
    const second = saveNow();
    await vi.waitFor(() => expect(puts).toHaveLength(2));
    canvas().load(flowA);
    lastPut()?.answer(json({ ...flowB, rev: 9 }));
    await second;
    expect(canvas().meta).toMatchObject({ id: 'A', rev: 0 });
  });

  it('ignores a save answer naming another flow in the store itself', () => {
    canvas().saved({ ...flowB, rev: 7 }, 'key', 99);
    expect(canvas().meta).toMatchObject({ id: 'A', rev: 0 });
  });
});

describe('opening another flow', () => {
  it('drops the confirmation, uploads and run state of the last one, but keeps them on a reload of the same flow', async () => {
    const pending = { ids: ['n'], title: 'Delete n?', detail: 'x' };
    const held = () => {
      useDeletion.setState({ pending });
      canvas().setUpload('n', { progress: 0.5 });
      useRuns.setState({ errors: { n: 'refused' }, viewing: { n: 'g1' }, starting: { n: true }, dismissedChain: 'c1' });
    };
    held();
    canvas().load({ ...flowA, rev: 1 });
    expect(useDeletion.getState().pending).toEqual(pending);
    expect(canvas().uploads).toEqual({ n: { progress: 0.5 } });
    expect(useRuns.getState().errors).toEqual({ n: 'refused' });

    canvas().load(flowB);
    expect(useDeletion.getState().pending).toBeNull();
    expect(canvas().uploads).toEqual({});
    expect(useRuns.getState()).toMatchObject({ errors: {}, viewing: {}, starting: {}, dismissedChain: null, gone: false });
    await flush();
  });
});
