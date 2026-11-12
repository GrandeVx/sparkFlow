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
    expect(entries.find((one) => one.id === 'moss-image')).toMatchObject({ available: false, installed: true, why: 'Cannot edit pictures' });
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
  // Trimmed from the live `/api/discover` on the Spark (2026-11-11): the commands and downloads are Studio's own.
  const oneshot = 'bash oneshot-setup-spark.sh --no-render';
  const part = (id: string, engine: string, state: string, how: string, shown: string, download: string, extra: object = {}) => ({
    id,
    label: id,
    engine,
    state,
    download,
    install: { how, shown, size_gb: null },
    ...extra,
  });
  const model = (key: string, label: string) => ({ model: key, model_metadata: { label } });
  const live = studioDiscoverSchema.parse({
    needs: [
      part('qwen-image-2.1', 'Picture (Qwen-Image-2.1)', 'expected', 'oneshot', oneshot, 'oneshot-setup-spark.sh (Comfy-Org/Qwen-Image-2.1)', model('qwen', 'Qwen-Image 2.1 Turbo')),
      part('flux3k-fast', 'Picture (FLUX3-K)', 'missing', 'oneshot', oneshot, 'oneshot-setup-spark.sh (black-forest-labs/flux-3-image-klein-comfy)', { optional: true, ...model('flux3k-fast', 'FLUX3-K Fast') }),
      part('flux3k-vae', 'Picture (FLUX3-K)', 'missing', 'oneshot', oneshot, 'oneshot-setup-spark.sh (black-forest-labs/flux-3-image-klein-comfy)', { optional: true }),
      part('flux3k-system-prompts', 'Picture (FLUX3-K)', 'missing', 'oneshot', `${oneshot} --flux3`, 'oneshot-setup-spark.sh --flux3 (black-forest-labs/flux-3-image-klein-pup)', { optional: true }),
      part('fasth3', 'Video (FastH3)', 'expected', 'oneshot', oneshot, 'oneshot-setup-spark.sh (FastVideo/FastVideo-FastH3-Comfy)', model('video', 'FastH3')),
      // Made missing here, though it is there on the Spark: a required part that is missing.
      part('h3-video-vae', 'Video (FastH3)', 'missing', 'oneshot', oneshot, 'oneshot-setup-spark.sh (FastVideo/FastVideo-FastH3-Comfy)', { optional: false }),
      part('fasth3-int8', 'Video (FastH3)', 'missing', 'oneshot', oneshot, 'oneshot-setup-spark.sh', { optional: true }),
      part('ref2va', 'Video (MiniMax H3)', 'found', 'oneshot', oneshot, 'oneshot-setup-spark.sh (Comfy-Org/MiniMax-H3)', model('ref2va', 'MiniMax H3 references')),
      part('drama3-checkpoint', 'Voice (Drama 3)', 'expected', 'hf', 'hf download fishaudio/drama-3 --local-dir /home/ascentgx10/models/drama-3', 'hf download fishaudio/drama-3', model('voice', 'Fish Audio Drama 3')),
      { ...part('music3-weights', 'Music (MiniMax-Music3)', 'expected', 'oneshot', `${oneshot} --music`, 'oneshot-setup-spark.sh --music (22 GB)', model('music', 'MiniMax-Music3')), install: { how: 'oneshot', shown: `${oneshot} --music`, size_gb: 22 } },
      part('whisper-faster', 'Speech check (Whisper)', 'expected', 'first_use', 'downloaded by faster-whisper on first use', 'downloaded by faster-whisper on first use', { optional: true }),
      part('whisper-openai', 'Speech check (Whisper)', 'missing', 'first_use', 'downloaded by openai-whisper on first use', 'downloaded by openai-whisper on first use', { optional: true }),
      part('motion-depth', 'Motion Previs', 'needs-conversion', 'script', 'bash scripts/setup-motion.sh', 'scripts/setup-motion.sh', { optional: true }),
      part('lora:camera-motion', 'LoRA hub', 'missing', 'lora', "the LoRA hub's Install", "the LoRA hub's Install (from huggingface.co/Jojocodex/minimax-h3-Camera-Motion-lora)", { optional: true }),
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
  // From the live `/api/sound/state`.
  const sound = studioSoundStateSchema.parse({
    kinds: {
      sfx: {
        ready: false,
        why: 'Stable Audio Open is not downloaded: … sign in, then run `bash oneshot-setup-spark.sh --sound`.',
        licence: 'Stable Audio Open 1.0 · Stability AI Community License',
      },
    },
  });
  const groups = modelGroups({
    caps: withLicences,
    discover: live,
    sound,
    providers: [{ id: 'qwen38', label: 'Qwen3.8', model: 'qwen3.8', vision: true, reachable: false }],
  });
  const group = (id: string) => groups.find((one) => one.id === id)?.models ?? [];
  const brief = (id: string) => group(id).map(({ label, status, detail, install }) => ({ label, status, detail, install }));

  it('groups by what each model makes, in a fixed order, leaving empty groups out', () => {
    expect(groups.map((one) => one.label)).toEqual(['Image', 'Video', 'Speech', 'Music', 'Sound effects', 'Upscale', 'LLM', 'Other']);
  });

  it("gives a missing model its engine's distinct commands and sources, and nothing to install for an installed one", () => {
    expect(brief('image')).toEqual([
      { label: 'Qwen 2.1 Turbo', status: 'installed', detail: undefined, install: undefined },
      {
        label: 'FLUX3-K Fast',
        status: 'missing',
        detail: undefined,
        install: {
          commands: [oneshot, `${oneshot} --flux3`],
          notes: [],
          sources: ['black-forest-labs/flux-3-image-klein-comfy', 'black-forest-labs/flux-3-image-klein-pup'],
        },
      },
    ]);
  });

  it('counts only required parts toward "partly installed", and states linking in plain words', () => {
    expect(brief('video').map(({ label, status, detail }) => [label, status, detail])).toEqual([
      ['FastH3', 'partial', '1 file it needs is missing'],
      ['MiniMax H3 references', 'link', undefined],
    ]);
    expect(group('video')[0]?.install).toEqual({ commands: [oneshot], notes: [], sources: ['FastVideo/FastVideo-FastH3-Comfy'] });
    expect(statusText.link).toBe('On disk, needs linking');
  });

  it('takes licences, reasons and sizes from the voice, music and sound states, matching song engines to discover', () => {
    expect(group('speech')[0]).toMatchObject({ status: 'installed', licence: 'Fish Audio Community License' });
    expect(group('music').map(({ label, status, detail, sizeGb, licence }) => ({ label, status, detail, sizeGb, licence }))).toEqual([
      { label: 'YuE2', status: 'installed', detail: undefined, sizeGb: undefined, licence: 'CC BY-NC 4.0' },
      { label: 'MiniMax Music 3', status: 'partial', detail: 'Not built', sizeGb: 22, licence: undefined },
    ]);
    expect(group('sfx')[0]).toMatchObject({
      status: 'missing',
      licence: 'Stable Audio Open 1.0 · Stability AI Community License',
      install: { commands: ['bash oneshot-setup-spark.sh --sound'], notes: [], sources: [] },
    });
  });

  it('installs in one click a missing required part Studio has an installer for, and nothing for one installed or to link', () => {
    // FLUX3-K's own file first, with the command Studio shows.
    expect(group('image')[1]?.need).toEqual({ id: 'flux3k-fast', command: oneshot });
    // FastH3 is there but its VAE (required) is not: that is what is installed.
    expect(group('video')[0]?.need).toEqual({ id: 'h3-video-vae', command: oneshot });
    expect(group('video')[1]?.need).toBeUndefined();
    expect(group('image')[0]?.need).toBeUndefined();
    // Downloaded on first use, or through the LoRA hub: nothing Studio's installer runs.
    expect(group('other').map((one) => one.need)).toEqual([undefined, undefined, undefined]);
    expect(group('video')[0]?.files?.map(({ id, present, optional }) => [id, present, optional])).toEqual([
      ['fasth3', true, false],
      ['h3-video-vae', false, false],
      ['fasth3-int8', false, true],
    ]);
  });

  it("lists Studio's upscale methods, ready or why not", () => {
    expect(brief('upscale').map(({ label, status }) => [label, status])).toEqual([
      ['ReCaVSR', 'installed'],
      ['H3 Upscaler', 'installed'],
    ]);
    const without = capabilitiesSchema.parse({ ...caps, actions: { upscale: { ...caps.actions?.upscale, recavsr_ready: false, recavsr_why: 'Run `bash spark/setup-recavsr.sh` first' } } });
    const recavsr = modelGroups({ caps: without, discover: live }).find((one) => one.id === 'upscale')?.models[0];
    expect(recavsr).toMatchObject({ status: 'missing', detail: 'Run `bash spark/setup-recavsr.sh` first', install: { commands: ['bash spark/setup-recavsr.sh'] } });
  });

  it('lists LLMs as running or not, and engines without a model by their parts, with notes kept apart from commands', () => {
    expect(brief('llm')).toEqual([{ label: 'Qwen3.8', status: 'stopped', detail: undefined, install: undefined }]);
    expect(group('other').map(({ label, status, note, install }) => [label, status, note, install])).toEqual([
      // Only an optional part is missing: installed, with nothing to install.
      ['Speech check (Whisper)', 'installed', '1 of 2 parts installed', undefined],
      ['Motion Previs', 'convert', undefined, { commands: ['bash scripts/setup-motion.sh'], notes: [], sources: [] }],
      ['LoRA hub', 'missing', undefined, { commands: [], notes: ["the LoRA hub's Install"], sources: ['Jojocodex/minimax-h3-Camera-Motion-lora'] }],
    ]);
  });
});
