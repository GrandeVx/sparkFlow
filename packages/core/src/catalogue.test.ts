import { describe, expect, it } from 'vitest';
import { modelCatalogue } from './catalogue';
import { caps } from './fixtures';
import { capabilitiesSchema, studioDiscoverSchema } from './studio';

const need = (id: string, engine: string, state: string, model?: string, label?: string, size?: number) => ({
  id,
  label: `${id} file`,
  engine,
  state,
  ...(model ? { model, model_metadata: { label } } : {}),
  install: { how: 'oneshot', size_gb: size ?? null },
});

// Trimmed from the live Studio 4.4.1 `/api/discover` on the Spark.
const discover = studioDiscoverSchema.parse({
  needs: [
    need('qwen-image-2.1', 'Picture (Qwen-Image-2.1)', 'expected', 'qwen', 'Qwen-Image 2.1 Turbo'),
    need('qwen-full', 'Picture (Qwen-Image-2.1)', 'missing', 'qwen-full', 'Qwen-Image 2.1 Full'),
    need('qwen-vae', 'Picture (Qwen-Image-2.1)', 'expected'),
    need('flux3k-fast', 'Picture (FLUX3-K)', 'missing', 'flux3k-fast', 'FLUX3-K Fast', 12.5),
    need('moss-image', 'Picture (MOSS-Image)', 'expected', 'moss-image', 'MOSS-Image'),
    need('fasth3', 'Video (FastH3)', 'expected', 'video', 'FastH3'),
    need('ref2va', 'Video (MiniMax H3)', 'missing', 'ref2va', 'MiniMax H3 references'),
    need('music3-weights', 'Music (MiniMax-Music3)', 'missing', 'music', 'MiniMax-Music3', 22),
    { id: 'odd' },
  ],
});
const withMoss = capabilitiesSchema.parse({
  ...caps,
  state: { ...caps.state, image_models: [...caps.state.image_models, { id: 'moss-image', label: 'MOSS-Image', note: '25 steps' }] },
});

describe('modelCatalogue', () => {
  it('lists the installed picture models first, then the missing ones with their size', () => {
    const catalogue = modelCatalogue('image', withMoss, discover);
    expect(catalogue?.param).toBe('image_model');
    expect(catalogue?.entries.map(({ id, available, installed, why }) => ({ id, available, installed, why }))).toEqual([
      { id: 'qwen', available: true, installed: true, why: undefined },
      { id: 'moss-image', available: true, installed: true, why: undefined },
      { id: 'qwen-full', available: false, installed: false, why: 'Not installed' },
      { id: 'flux3k-fast', available: false, installed: false, why: 'Not installed' },
    ]);
    expect(catalogue?.entries[3]).toMatchObject({ label: 'FLUX3-K Fast', note: 'flux3k-fast file', sizeGb: 12.5, tags: ['FLUX3-K'] });
    expect(catalogue?.tags).toEqual(['Qwen-Image-2.1', 'Installed', 'MOSS-Image', 'FLUX3-K']);
  });

  it('marks an installed picture model an edit cannot use, and a model whose files are only partly there', () => {
    const entries = modelCatalogue('image', withMoss, discover, true)?.entries ?? [];
    expect(entries.find((one) => one.id === 'moss-image')).toMatchObject({ available: false, installed: true, why: 'Not for edits' });
    // moss-image's files are there but Studio does not offer it: not usable, so not installed.
    const partly = modelCatalogue('image', caps, discover)?.entries ?? [];
    expect(partly.find((one) => one.id === 'moss-image')).toMatchObject({ installed: false, why: 'Not installed' });
  });

  it('offers Qwen 2.1 Full to an edit when Studio has its base model', () => {
    const full = { id: 'qwen-full', label: 'Qwen 2.1 Full', note: '40 steps' };
    const based = capabilitiesSchema.parse({
      state: { ...caps.state, image_models: [...caps.state.image_models, full] },
      edit: { ...caps.edit, base: true },
    });
    expect(modelCatalogue('image', based, discover, true)?.entries.slice(0, 2).map((one) => [one.id, one.available])).toEqual([
      ['qwen', true],
      ['qwen-full', true],
    ]);
  });

  it("lists Video's engines from Studio's qualities and the video models that are missing", () => {
    const catalogue = modelCatalogue('video', caps, discover);
    expect(catalogue?.param).toBe('quality');
    expect(catalogue?.entries.map(({ id, label, available }) => [id, label, available])).toEqual([
      ['fh8', 'FastH3: 8 passes', true],
      ['fh4', 'FastH3: 4 passes', true],
      ['h3', 'MiniMax H3: 20 passes', true],
      ['ref2va', 'MiniMax H3 references', false],
    ]);
    expect(catalogue?.tags).toEqual(['FastH3', 'Installed', 'MiniMax H3']);
  });

  it('works without discover and has nothing for nodes without a model', () => {
    expect(modelCatalogue('image', caps, undefined)?.entries.map((one) => one.id)).toEqual(['qwen']);
    expect(modelCatalogue('text', caps, discover)).toBeNull();
  });
});
