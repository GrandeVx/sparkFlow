import { describe, expect, it } from 'vitest';
import { llmWarnings, type LlmProviderView } from './llm';

const view = (state?: 'stopped' | 'starting' | 'running' | 'stopping' | 'failed'): LlmProviderView => ({
  id: 'qwen38',
  label: 'Qwen3.8',
  model: 'qwen3.8',
  vision: true,
  reachable: state === 'running',
  ...(state === undefined ? {} : { service: { state, since: '2026-11-11T10:00:00Z' } }),
});

describe('llmWarnings', () => {
  it('warns while a service the server starts holds memory, and never for one without a service', () => {
    expect(llmWarnings([view('running')])).toEqual(['Qwen3.8 is loaded: stop it before generating images or video']);
    expect(llmWarnings([view('stopping')])).toEqual(['Qwen3.8 is loaded: stop it before generating images or video']);
    expect(llmWarnings([view('starting')])).toEqual(['Qwen3.8 is loading: stop it before generating images or video']);
    expect(llmWarnings([view('stopped'), view('failed'), { ...view(), reachable: true }])).toEqual([]);
    expect(llmWarnings(undefined)).toEqual([]);
  });
});
