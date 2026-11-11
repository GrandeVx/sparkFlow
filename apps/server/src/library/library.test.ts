import { characterSchema, placeSchema, type Character, type StudioRequest } from '@spark-flow/core';
import { caps } from '@spark-flow/core/fixtures';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { createFlowStore } from '../flows/store';
import { createRunner } from '../runner/runner';
import type { StudioClient } from '../studio-client';
import { createEntryStore } from './store';
import { createWorkshop } from './workshop';

const json = (method: string, body: unknown) => ({ method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });

// A Studio that queues jobs and never runs them, and records what it was sent and asked to cancel.
function fakeStudio() {
  const sent: StudioRequest[] = [];
  const cancelled: string[] = [];
  const fail = () => Promise.reject(new Error('not used'));
  const client: StudioClient = {
    capabilities: async () => caps,
    submit: async (request) => {
      sent.push(request);
      return { ok: true, id: `job-${sent.length}` };
    },
    jobs: async () => [],
    job: async (id) => ({ id, status: cancelled.includes(id) ? 'cancelled' : 'running', outputs: [], error: null }),
    cancel: async (id) => {
      cancelled.push(id);
      return { ok: true };
    },
    file: fail,
    upload: fail,
    probe: fail,
    releaseMemory: fail,
    compose: fail,
  };
  return { client, sent, cancelled };
}

let dataDir = '';
let stopped = new AbortController();
beforeEach(async () => {
  dataDir = await fs.mkdtemp(path.join(tmpdir(), 'spark-flow-library-'));
  stopped = new AbortController();
});
afterEach(() => stopped.abort());

function setup() {
  const studio = fakeStudio();
  const pictures = createFlowStore(path.join(dataDir, 'library'));
  const runner = createRunner({ store: pictures, studio: studio.client, pollMs: 1, seed: () => 7, signal: stopped.signal });
  const library = {
    characters: createEntryStore(dataDir, 'characters', characterSchema),
    places: createEntryStore(dataDir, 'places', placeSchema),
    workshop: createWorkshop(pictures, runner),
  };
  const app = createApp({ studioUrl: 'http://studio.test', allowedHosts: ['localhost'], library });
  return { app, studio, pictures, library };
}

describe('library storage', () => {
  it('keeps entries as files, refuses unsafe ids and stale saves, and lists the newest first', async () => {
    const store = createEntryStore(dataDir, 'characters', characterSchema);
    const mara = await store.create({ name: 'Mara', description: 'A woman in a red coat.', pictures: {}, history: {} });
    const sam = await store.create({ name: 'Sam', description: '', pictures: {}, history: {} });
    expect(await fs.readdir(path.join(dataDir, 'characters'))).toHaveLength(2);
    const saved = await store.replace(mara.id, { ...mara, pictures: { face: 'faces/m.png' } });
    expect(saved).toMatchObject({ ok: true, entry: { rev: 1, pictures: { face: 'faces/m.png' } } });
    expect(await store.replace(mara.id, { ...mara, name: 'Old' })).toMatchObject({ ok: false, reason: 'conflict', current: { rev: 1 } });
    expect((await store.list()).map((one) => one.name)).toEqual(['Mara', 'Sam']);
    for (const id of ['../x', 'a/b', '']) expect(await store.get(id)).toBeNull();
    expect(await store.remove(sam.id)).toBe(true);
    expect(await store.remove(sam.id)).toBe(false);
    expect((await fs.readdir(path.join(dataDir, 'characters'))).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });
});

describe('/app-api/characters', () => {
  it('creates, saves with a rev check and refuses a picture that is not one', async () => {
    const { app } = setup();
    const created = await app.request('/app-api/characters', json('POST', { name: 'Mara', description: 'A woman in a red coat.' }));
    expect(created.status).toBe(201);
    const mara = (await created.json()) as Character;
    const put = await app.request(`/app-api/characters/${mara.id}`, json('PUT', { ...mara, pictures: { face: 'faces/m.png' } }));
    expect(await put.json()).toMatchObject({ rev: 1 });
    expect((await app.request(`/app-api/characters/${mara.id}`, json('PUT', mara))).status).toBe(409);
    const bad = await app.request(`/app-api/characters/${mara.id}`, json('PUT', { ...mara, rev: 1, pictures: { face: 'voices/m.wav' } }));
    expect(bad.status).toBe(400);
  });

  it('makes a face from words, then the front from the face and the back turned from the front', async () => {
    const { app, studio, library } = setup();
    const mara = await library.characters.create({ name: 'Mara', description: 'A woman in a red coat.', pictures: {}, history: {} });
    const make = (slot: string, count?: number) => app.request(`/app-api/characters/${mara.id}/takes/${slot}`, json('POST', count === undefined ? {} : { count }));
    expect(await (await make('front')).json()).toEqual({ error: 'Pick a face first: the front is made from it' });
    expect((await make('plate')).status).toBe(400);
    expect((await make('face', 2)).status).toBe(202);
    expect(studio.sent[0]).toMatchObject({ kind: 'scout', params: { count: 2, width: 1024, height: 1024 } });
    expect(String(studio.sent[0]?.params['prompt'])).toBe(
      'Close-up portrait, head and shoulders only, centred, facing the camera, plain seamless backdrop, soft even light, photoreal. A woman in a red coat.',
    );
    expect((await make('face')).status).toBe(409);
    await library.characters.replace(mara.id, { ...mara, pictures: { face: 'faces/m.png', front: 'fronts/m.png' } });
    expect((await make('front')).status).toBe(202);
    expect(studio.sent[1]).toMatchObject({ kind: 'edit', params: { image: 'faces/m.png', image_model: 'qwen' } });
    expect((await make('back')).status).toBe(202);
    expect(studio.sent[2]).toMatchObject({ kind: 'edit', params: { image: 'fronts/m.png', angles: [{ direction: 'back' }] } });
    const takes = await (await app.request(`/app-api/characters/${mara.id}/takes`)).json();
    expect(takes).toMatchObject({ face: { running: true, job: 'job-1', pictures: [] }, back: { running: true } });
  });

  it('cancels what a run started when its entry was deleted meanwhile', async () => {
    const { library } = setup();
    const removed: string[] = [];
    // A workshop whose run lands while the entry is deleted.
    const workshop = {
      ...library.workshop,
      generate: async (_kind: string, entry: { id: string }) => {
        await library.characters.remove(entry.id);
        return { status: 202 as const, body: { job: 'job-1' } };
      },
      remove: async (id: string) => {
        removed.push(id);
      },
    };
    const app = createApp({ studioUrl: 'http://studio.test', allowedHosts: ['localhost'], library: { ...library, workshop } });
    const mara = await library.characters.create({ name: 'Mara', description: '', pictures: {}, history: {} });
    expect((await app.request(`/app-api/characters/${mara.id}/takes/face`, json('POST', {}))).status).toBe(404);
    expect(removed).toEqual([mara.id]);
  });

  it('deletes an entry and cancels its pictures in the making', async () => {
    const { app, studio, library, pictures } = setup();
    const mara = await library.characters.create({ name: 'Mara', description: '', pictures: {}, history: {} });
    await app.request(`/app-api/characters/${mara.id}/takes/face`, json('POST', {}));
    expect((await app.request(`/app-api/characters/${mara.id}`, { method: 'DELETE' })).status).toBe(204);
    expect(studio.cancelled).toEqual(['job-1']);
    expect(await pictures.get(mara.id)).toBeNull();
    expect((await app.request(`/app-api/characters/${mara.id}`)).status).toBe(404);
  });
});
