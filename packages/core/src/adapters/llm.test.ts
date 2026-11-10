import { describe, expect, it } from 'vitest';
import { node } from '../fixtures';
import { buildLlmRequest } from './llm';

const qwen = { id: 'qwen38', label: 'Qwen3.8 Flash Next', model: 'qwen3.8-flash-next', vision: true };
const blind = { id: 'small', label: 'Small', model: 'small-1', vision: false };
const llm = (params = {}) => node('l', 'llm', { prompt: 'Write a tagline.', params });
const pic = [{ type: 'image' as const, path: 'scouts/a.png' }];

describe('LLM adapter', () => {
  it("asks the node's provider, else the first, with connected context as the system message", () => {
    expect(buildLlmRequest(llm(), {}, [qwen, blind])).toEqual({
      ok: true,
      request: { kind: 'llm', target: 'llm', params: { provider: 'qwen38', model: 'qwen3.8-flash-next', prompt: 'Write a tagline.', images: [] } },
    });
    const built = buildLlmRequest(llm({ provider: 'small' }), { context: [{ type: 'text', text: 'A bakery.' }, { type: 'text', text: 'In Rome.' }] }, [qwen, blind]);
    expect(built.ok && built.request.params).toMatchObject({ provider: 'small', system: 'A bakery.\n\nIn Rome.' });
  });

  it('sends pictures to a provider with vision and refuses them otherwise', () => {
    const built = buildLlmRequest(llm(), { images: pic }, [qwen]);
    expect(built.ok && built.request.params['images']).toEqual(['scouts/a.png']);
    expect(buildLlmRequest(llm(), { images: pic }, [blind])).toEqual({ ok: false, errors: ['Small does not take images'] });
  });

  it('refuses more pictures than one request carries', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ type: 'image' as const, path: `scouts/${i}.png` }));
    expect(buildLlmRequest(llm(), { images: many }, [qwen])).toEqual({ ok: false, errors: ['At most 8 images in one request'] });
  });

  it('refuses no prompt and no provider', () => {
    expect(buildLlmRequest(node('l', 'llm'), {}, [qwen])).toEqual({ ok: false, errors: ['Write a prompt or connect a Text node'] });
    expect(buildLlmRequest(llm(), {}, [])).toEqual({ ok: false, errors: ['No LLM is configured on the server'] });
  });
});
