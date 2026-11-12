import { describe, expect, it } from 'vitest';
import { caps } from './fixtures';
import { modelChips, modelFacts } from './modelFacts';

describe('modelChips', () => {
  it("puts what a model can do first, then our qualities, then Studio's, at most five", () => {
    expect(modelChips('video', 'video', caps)).toHaveLength(5);
    expect(modelChips('video', 'video', caps).slice(0, 3)).toEqual(['Text → Video', 'Image → Video', 'With sound']);
    expect(modelChips('ltx', 'uncensored', undefined, { max: 4 })).toEqual(['Text → Video', 'Image → Video', 'Audio → Video', 'With sound']);
  });

  it('derives an edit, a song length, an upscale size and vision from Studio and the provider', () => {
    expect(modelChips('image', caps.edit.models[0]?.id ?? '', caps)).toContain('Image edit');
    expect(modelChips('music', 'yue2', caps)).toContain('Up to 5 min');
    expect(modelChips('upscale', 'h3', caps)).toEqual(['Upscale', 'Up to 4 MP']);
    expect(modelChips('llm', 'qwen38', caps, { vision: true })).toEqual(['Chat', 'Vision', 'FP4']);
  });

  it('knows nothing of an unknown model, and every image is a bundled WebP', () => {
    expect(modelChips('other', 'LoRA hub', caps)).toEqual([]);
    for (const facts of Object.values(modelFacts)) if (facts.image) expect(facts.image.src).toMatch(/^\/models\/[a-z0-9-]+\.webp$/);
  });
});
