import { describe, expect, it } from 'vitest';
import { modelCatalogue, modelGroups, statusText } from './catalogue';
import { caps } from './fixtures';
import { capabilitiesSchema, studioDiscoverSchema, studioSoundStateSchema } from './studio';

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

describe('modelGroups', () => {
  const part = (id: string, engine: string, state: string, extra: object = {}) => ({ id, label: id, engine, state, ...extra });
  const shown = (command: string, size?: number) => ({ install: { how: 'oneshot', shown: command, size_gb: size ?? null } });
  // Trimmed from the live `/api/discover`, `/api/sound/state`, and the licences of `/api/voice/state` and `/api/music/state`.
  const live = studioDiscoverSchema.parse({
    needs: [
      part('qwen-image-2.1', 'Picture (Qwen-Image-2.1)', 'expected', { model: 'qwen', model_metadata: { label: 'Qwen-Image 2.1 Turbo' } }),
      part('flux3k-fast', 'Picture (FLUX3-K)', 'missing', { model: 'flux3k-fast', model_metadata: { label: 'FLUX3-K Fast' }, ...shown('bash oneshot.sh') }),
      part('fasth3', 'Video (FastH3)', 'expected', { model: 'video', model_metadata: { label: 'FastH3' } }),
      part('h3-vae', 'Video (FastH3)', 'missing', { optional: false }),
      part('fasth3-int8', 'Video (FastH3)', 'missing', { optional: true }),
      part('ref2va', 'Video (MiniMax H3)', 'found', { model: 'ref2va', model_metadata: { label: 'MiniMax H3 references' } }),
      part('drama3', 'Voice (Drama 3)', 'expected', { model: 'voice', model_metadata: { label: 'Fish Audio Drama 3' } }),
      part('music3', 'Music (MiniMax-Music3)', 'expected', { model: 'music', model_metadata: { label: 'MiniMax-Music3' }, ...shown('bash music.sh', 22) }),
      part('whisper-faster', 'Speech check (Whisper)', 'expected', { install: { how: 'first_use', shown: 'downloaded on first use' } }),
      part('whisper-openai', 'Speech check (Whisper)', 'missing', { install: { how: 'first_use', shown: 'downloaded on first use' } }),
      part('motion-depth', 'Motion Previs', 'needs-conversion', shown('bash motion.sh')),
    ],
  });
  const withLicences = capabilitiesSchema.parse({
    ...caps,
    voice: { ...caps.voice, licence: 'Fish Audio Community License' },
    music: {
      ...caps.music,
      engines: {
        yue2: { ...caps.music?.engines['yue2'], credit: 'YuE2', licence: 'CC BY-NC 4.0' },
        music3: { ...caps.music?.engines['music3'], available: false, why: 'Not built', credit: 'MiniMax-Music3' },
      },
    },
  });
  const sound = studioSoundStateSchema.parse({
    kinds: { sfx: { ready: false, why: 'Gated: accept it, then run `bash oneshot.sh --sound`.', licence: 'Stability AI Community License' } },
  });
  const groups = modelGroups({
    caps: withLicences,
    discover: live,
    sound,
    providers: [{ id: 'qwen38', label: 'Qwen3.8', model: 'qwen3.8', vision: true, reachable: false }],
  });
  const view = (id: string) =>
    groups.find((group) => group.id === id)?.models.map(({ label, status, detail, sizeGb, licence, install }) => ({ label, status, detail, sizeGb, licence, install }));

  it('groups by what each model makes, in a fixed order, leaving empty groups out', () => {
    expect(groups.map((group) => group.label)).toEqual(['Image', 'Video', 'Speech', 'Music', 'Sound effects', 'LLM', 'Other']);
  });

  it("states each model in plain words, with the install command only for what is not installed", () => {
    expect(view('image')).toEqual([
      { label: 'Qwen 2.1 Turbo', status: 'installed', detail: undefined, sizeGb: undefined, licence: undefined, install: undefined },
      { label: 'FLUX3-K Fast', status: 'missing', detail: undefined, sizeGb: undefined, licence: undefined, install: 'bash oneshot.sh' },
    ]);
    // A required file of FastH3 is missing; an optional one does not count.
    expect(view('video')?.map(({ label, status, detail }) => [label, status, detail])).toEqual([
      ['FastH3', 'partial', '1 file it needs is missing'],
      ['MiniMax H3 references', 'link', undefined],
    ]);
    expect(statusText.link).toBe('On disk, needs linking');
  });

  it('takes licences, reasons and sizes from the voice, music and sound states, matching song engines to discover', () => {
    expect(view('speech')?.[0]).toMatchObject({ status: 'installed', licence: 'Fish Audio Community License' });
    expect(view('music')).toEqual([
      { label: 'YuE2', status: 'installed', detail: undefined, sizeGb: undefined, licence: 'CC BY-NC 4.0', install: undefined },
      { label: 'MiniMax Music 3', status: 'partial', detail: 'Not built', sizeGb: 22, licence: undefined, install: 'bash music.sh' },
    ]);
    expect(view('sfx')).toEqual([
      {
        label: 'Sound effects',
        status: 'missing',
        detail: 'Gated: accept it, then run `bash oneshot.sh --sound`.',
        sizeGb: undefined,
        licence: 'Stability AI Community License',
        install: 'bash oneshot.sh --sound',
      },
    ]);
  });

  it('lists LLM providers as running or not, and engines without a model of their own by their parts', () => {
    expect(view('llm')).toEqual([
      { label: 'Qwen3.8', status: 'stopped', detail: undefined, sizeGb: undefined, licence: undefined, install: undefined },
    ]);
    expect(groups.at(-1)?.models.map(({ label, status, note, install }) => [label, status, note, install])).toEqual([
      ['Speech check (Whisper)', 'partial', '1 of 2 parts installed', undefined],
      ['Motion Previs', 'convert', undefined, 'bash motion.sh'],
    ]);
  });
});
