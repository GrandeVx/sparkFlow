import { flowSchema, type Flow } from '@spark-flow/core';
import { flow, node } from '@spark-flow/core/fixtures';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useCanvas } from '../canvas/store';
import { startUpload } from './startUpload';

let finish: (path: string) => void = () => {};
vi.mock('../api/upload', () => ({
  uploadFile: () => new Promise<string>((resolve) => (finish = resolve)),
}));

// Two flows with an Upload node of the same id, as a duplicate has.
const flowA = flowSchema.parse({ ...flow([node('u', 'upload')], [], 'A'), name: 'Flow A' });
const flowB = flowSchema.parse({ ...flow([node('u', 'upload')], [], 'B'), name: 'Flow B' });
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

afterEach(() => vi.unstubAllGlobals());

describe('an upload that ends after its flow was left', () => {
  it('goes into its own flow through the server, not into the flow open now', async () => {
    const calls: { method: string; url: string; body?: Flow }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET';
      const body = typeof init.body === 'string' ? (JSON.parse(init.body) as Flow) : undefined;
      calls.push({ method, url, ...(body ? { body } : {}) });
      return json(method === 'PUT' ? { ...body, rev: 1 } : flowA);
    });
    useCanvas.getState().load(flowA);
    const uploading = startUpload('u', new File(['x'], 'fox.png'));
    expect(useCanvas.getState().uploads['u']).toEqual({ progress: 0 });

    useCanvas.getState().load(flowB);
    finish('uploads/fox.png');
    await uploading;

    expect(calls.map(({ method, url }) => `${method} ${url}`)).toEqual(['GET /app-api/flows/A', 'PUT /app-api/flows/A']);
    expect(calls[1]?.body?.nodes[0]).toMatchObject({ id: 'u', name: 'fox.png', asset: { type: 'image', path: 'uploads/fox.png' } });
    expect(useCanvas.getState().nodes[0]?.data.asset).toBeUndefined();
    expect(useCanvas.getState().uploads).toEqual({});
  });
});
