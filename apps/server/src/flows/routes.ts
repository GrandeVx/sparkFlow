import { flowSchema, telaRefineSchema, withoutConsent } from '@spark-flow/core';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { Runner, RunnerResult } from '../runner/runner';
import type { FlowStore } from './store';

const createSchema = z.object({ name: z.string().trim().min(1).max(200).default('Untitled flow') });

export async function bodyOf<T>(c: Context, schema: z.ZodType<T>): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  const text = await c.req.text();
  let json: unknown;
  try {
    json = text === '' ? {} : JSON.parse(text);
  } catch {
    return { ok: false, error: 'The body is not JSON' };
  }
  const parsed = schema.safeParse(json);
  return parsed.success ? { ok: true, data: parsed.data } : { ok: false, error: z.prettifyError(parsed.error) };
}

const notFound = (c: Context) => c.json({ error: 'No such flow' }, 404);
const answer = (c: Context, result: RunnerResult) => c.json(result.body, result.status);

// `deleted`: told after a flow or a generation is deleted (our own files nothing names any more are removed).
export function flowRoutes(store: FlowStore, runner: Runner, deleted: () => void = () => undefined): Hono {
  const app = new Hono();

  app.get('/', async (c) => c.json(await store.list()));

  app.post('/', async (c) => {
    const body = await bodyOf(c, createSchema);
    return body.ok ? c.json(await store.create(body.data.name), 201) : c.json({ error: body.error }, 400);
  });

  app.get('/:id', async (c) => {
    const flow = await store.get(c.req.param('id'));
    return flow === null ? notFound(c) : c.json(flow);
  });

  app.put('/:id', async (c) => {
    const body = await bodyOf(c, flowSchema);
    if (!body.ok) return c.json({ error: body.error }, 400);
    if (body.data.id !== c.req.param('id')) return c.json({ error: 'The body names another flow' }, 400);
    const result = await store.replace(body.data.id, body.data);
    if (result.ok) {
      void runner.release(result.dropped);
      return c.json(result.flow);
    }
    if (result.reason === 'missing') return notFound(c);
    return c.json({ error: 'The flow changed since this copy was loaded', flow: result.current }, 409);
  });

  app.delete('/:id', async (c) => {
    const removed = await store.remove(c.req.param('id'));
    if (removed === null) return notFound(c);
    void runner.release(removed.dropped);
    deleted();
    return c.body(null, 204);
  });

  // A copy with the same nodes, edges and generations, and the same ids: they are unique within a flow, every record
  // that names them (edges, mentions, `selected`) lives in that flow's file, and the page drops what it held for one
  // flow when it opens another. Jobs in flight stay with the original; a voice-clone consent is not copied: it was
  // given for that node by its user.
  app.post('/:id/duplicate', async (c) => {
    const source = await store.get(c.req.param('id'));
    if (source === null) return notFound(c);
    const nodes = source.nodes.map((node) => ({
      ...node,
      params: withoutConsent(node.params),
      pendingJob: undefined,
      submitting: undefined,
      draftSession: undefined,
    }));
    const name = `${source.name} copy`.slice(0, 200);
    return c.json(await store.create(name, { nodes, edges: source.edges, viewport: source.viewport }), 201);
  });

  app.post('/:id/nodes/:nodeId/run', async (c) => answer(c, await runner.run(c.req.param('id'), c.req.param('nodeId'))));
  app.post('/:id/nodes/:nodeId/run-from', async (c) =>
    answer(c, await runner.runFrom(c.req.param('id'), c.req.param('nodeId'))),
  );
  app.post('/:id/nodes/:nodeId/cancel', async (c) =>
    answer(c, await runner.cancel(c.req.param('id'), c.req.param('nodeId'))),
  );

  // Tela Draft -> Preview Approval -> Latent x0 Refine endpoints.
  app.post('/:id/nodes/:nodeId/draft/approve', async (c) => {
    const res = await runner.approveDraft(c.req.param('id'), c.req.param('nodeId'));
    return c.json(res.body, res.status);
  });

  app.post('/:id/nodes/:nodeId/draft/refine', async (c) => {
    const body = await bodyOf(c, telaRefineSchema);
    if (!body.ok) return c.json({ error: body.error }, 400);
    return answer(c, await runner.refineDraft(c.req.param('id'), c.req.param('nodeId'), body.data));
  });

  app.delete('/:id/nodes/:nodeId/draft', async (c) => {
    const res = await runner.discardDraft(c.req.param('id'), c.req.param('nodeId'));
    return res.status === 204 ? c.body(null, 204) : c.json(res.body, res.status);
  });

  // Generations are the runner's, so a client save cannot drop one: this does. The files stay in Studio.
  app.delete('/:id/nodes/:nodeId/generations/:generationId', async (c) => {
    const { id, nodeId, generationId } = c.req.param();
    const stored = await store.get(id);
    if (stored === null) return notFound(c);
    const node = stored.nodes.find((one) => one.id === nodeId);
    if (!node?.generations.some((one) => one.id === generationId)) return c.json({ error: 'No such node or generation' }, 404);
    const flow = await store.update(id, (current) => ({
      ...current,
      nodes: current.nodes.map((one) =>
        one.id === nodeId
          ? {
              ...one,
              generations: one.generations.filter((generation) => generation.id !== generationId),
              ...(one.selected === generationId ? { selected: undefined } : {}),
            }
          : one,
      ),
    }));
    if (flow === null) return notFound(c);
    deleted();
    return c.json(flow);
  });

  return app;
}
