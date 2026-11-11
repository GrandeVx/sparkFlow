import { idSchema, librarySlots, type LibraryEntry, type LibraryKind, type LibrarySlot } from '@spark-flow/core';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { bodyOf } from '../flows/routes';
import type { EntryStore } from './store';
import type { Workshop } from './workshop';

const createSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().max(2000).default(''),
});
const generateSchema = z.object({ count: z.number().int().min(1).max(4).default(1) });

// `/app-api/characters` and `/app-api/places`: list, get, create, replace (refused for an older rev, as flows are),
// delete; and each entry's pictures in the making (its takes), made and cancelled per slot. Deleting an entry leaves
// the flows that use it running from their own copy (the node's `entry`).
export function libraryRoutes<T extends LibraryEntry>(kind: LibraryKind, entries: EntryStore<T>, schema: z.ZodType<T>, workshop: Workshop): Hono {
  const app = new Hono();
  const words = kind === 'character' ? 'character' : 'place';
  const notFound = (c: Context) => c.json({ error: `No such ${words}` }, 404);
  const slotOf = (slot: string) => (librarySlots[kind] as readonly string[]).includes(slot) ? (slot as LibrarySlot) : null;

  app.get('/', async (c) => c.json(await entries.list()));

  app.post('/', async (c) => {
    const body = await bodyOf(c, createSchema);
    if (!body.ok) return c.json({ error: body.error }, 400);
    return c.json(await entries.create({ ...body.data, pictures: {}, history: {} } as Omit<T, 'id' | 'rev' | 'updatedAt'>), 201);
  });

  app.get('/:id', async (c) => {
    const entry = await entries.get(c.req.param('id'));
    return entry === null ? notFound(c) : c.json(entry);
  });

  app.put('/:id', async (c) => {
    const body = await bodyOf(c, schema);
    if (!body.ok) return c.json({ error: body.error }, 400);
    if (body.data.id !== c.req.param('id')) return c.json({ error: `The body names another ${words}` }, 400);
    const result = await entries.replace(body.data.id, body.data);
    if (result.ok) return c.json(result.entry);
    if (result.reason === 'missing') return notFound(c);
    return c.json({ error: `The ${words} changed since this copy was loaded`, entry: result.current }, 409);
  });

  app.delete('/:id', async (c) => {
    const id = c.req.param('id');
    if (!idSchema.safeParse(id).success || !(await entries.remove(id))) return notFound(c);
    await workshop.remove(id);
    return c.body(null, 204);
  });

  app.get('/:id/takes', async (c) => c.json(await workshop.takes(c.req.param('id'))));

  app.post('/:id/takes/:slot', async (c) => {
    const slot = slotOf(c.req.param('slot'));
    const body = await bodyOf(c, generateSchema);
    if (!body.ok) return c.json({ error: body.error }, 400);
    const entry = await entries.get(c.req.param('id'));
    if (entry === null) return notFound(c);
    if (slot === null) return c.json({ error: `A ${words} has no ${c.req.param('slot')} picture` }, 400);
    const result = await workshop.generate(kind, entry, slot, body.data.count);
    // Deleted meanwhile: what the run started goes with it.
    if ((await entries.get(entry.id)) === null) {
      await workshop.remove(entry.id);
      return notFound(c);
    }
    return c.json(result.body, result.status);
  });

  app.post('/:id/takes/:slot/cancel', async (c) => {
    const slot = slotOf(c.req.param('slot'));
    if (slot === null) return c.json({ error: `A ${words} has no ${c.req.param('slot')} picture` }, 400);
    const result = await workshop.cancel(c.req.param('id'), slot);
    return c.json(result.body, result.status);
  });

  return app;
}
