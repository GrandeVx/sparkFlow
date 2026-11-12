import type { LlmProviderView } from './llm';
import type { NodeType } from './nodes';
import { modelParam, nodeOptions, upscaleMethods, type Choice } from './options';
import type { Capabilities, StudioDiscover, StudioNeed, StudioSoundState } from './studio';

export type CatalogueEntry = {
  id: string;
  label: string;
  note?: string;
  // Studio can run it for this node now.
  available: boolean;
  installed: boolean;
  // Why it cannot be chosen, when it cannot.
  why?: string;
  sizeGb?: number;
  tags: string[];
};
export type Catalogue = { param: string; entries: CatalogueEntry[]; tags: string[] };

// Hard-coded: which of discover's model needs belong to which node type. Studio labels each need's engine
// "Picture (<family>)" or "Video (<family>)" (app/discover.py), and has no other field saying what a model makes.
const enginePrefix: Partial<Record<NodeType, string>> = { image: 'Picture', video: 'Video' };

// "Picture (FLUX3-K)" -> "FLUX3-K".
const familyOf = (engine: string) => /\(([^)]+)\)/.exec(engine)?.[1];
// "FastH3: 8 passes" -> "FastH3".
const qualityFamily = (label: string) => label.split(':')[0]?.trim();
const tagged = (...tags: (string | undefined)[]): string[] => tags.filter((tag): tag is string => tag !== undefined && tag !== '');

function fromNeed(need: StudioNeed, model: string, installed: boolean, why: string): CatalogueEntry {
  const size = need.install?.size_gb;
  const label = need.model_metadata?.label ?? need.label;
  return {
    id: model,
    label,
    // The file's own name says more ("FLUX3-K Fast (16 steps)").
    ...(need.label === label ? {} : { note: need.label }),
    available: false,
    installed,
    why,
    ...(size == null ? {} : { sizeGb: size }),
    tags: tagged(familyOf(need.engine), installed ? 'Installed' : undefined),
  };
}

function fromChoice(choice: Choice, family: string | undefined, need: StudioNeed | undefined): CatalogueEntry {
  const size = need?.install?.size_gb;
  return {
    id: String(choice.value),
    label: choice.label,
    ...(choice.note === undefined ? {} : { note: choice.note }),
    available: true,
    installed: true,
    ...(size == null ? {} : { sizeGb: size }),
    tags: tagged(family, 'Installed'),
  };
}

const cannotEdit = 'Cannot edit pictures';

// Every model a node of `type` could use, installed or not: what Studio offers now (from `/api/state` and
// `/api/edit/state`, selectable) first, then the models `/api/discover` knows for that type that are missing.
// `editing`: an Image node with pictures connected. Null for node types without a model.
export function modelCatalogue(
  type: NodeType,
  caps: Capabilities,
  discover: StudioDiscover | undefined,
  editing = false,
): Catalogue | null {
  const param = modelParam[type];
  const prefix = enginePrefix[type];
  if (param === undefined || prefix === undefined) return null;
  const offered = nodeOptions(type, caps, editing).params[param]?.options ?? [];
  const needs = (discover?.needs ?? []).filter(
    (need): need is StudioNeed & { model: string } => typeof need.model === 'string' && need.engine.startsWith(prefix),
  );
  const needOf = (id: string) => needs.find((need) => need.model === id);

  const available = offered.map((choice) => {
    const need = needOf(String(choice.value));
    const family = type === 'video' ? qualityFamily(choice.label) : need && familyOf(need.engine);
    return fromChoice(choice, family, need);
  });
  // An edit offers only some of the picture models Studio has: the others are there, and say why they cannot be used.
  const unfit = type === 'image' && editing
    ? caps.state.image_models
        .filter((model) => !available.some((entry) => entry.id === model.id))
        .map((model) => {
          const need = needOf(model.id);
          const choice = { value: model.id, label: model.label, note: model.note };
          return { ...fromChoice(choice, need && familyOf(need.engine), need), available: false, why: cannotEdit };
        })
    : [];
  const offeredIds = new Set([...available, ...unfit].map((entry) => entry.id));
  const others = needs
    .filter((need) => !offeredIds.has(need.model))
    // A video model Studio has is one of the engines offered; a picture model it has is offered or unfit above.
    .filter((need) => !(type === 'video' && need.state === 'expected'))
    .map((need) => fromNeed(need, need.model, false, 'Not installed'));
  const entries = [...available, ...unfit, ...others];
  return { param, entries, tags: [...new Set(entries.flatMap((entry) => entry.tags))] };
}

// The Models page: every model Studio knows, grouped by what it makes, each with its state in plain words.

export type ModelStatus = 'installed' | 'partial' | 'missing' | 'link' | 'convert' | 'running' | 'stopped';
export type ModelInfo = {
  id: string;
  label: string;
  note?: string;
  status: ModelStatus;
  // Studio's reason, when it gives one.
  detail?: string;
  sizeGb?: number;
  licence?: string;
  // How to install it, from what Studio shows for its missing parts; only for one that is not installed.
  install?: Install;
  // The need Studio's one-click install takes (`POST /api/discover/install`), for one missing or partly installed
  // whose missing part has an installer Studio runs (app/installs.py start()); `command`: what Studio shows it runs.
  need?: { id: string; command?: string };
  // Its files and the engine's, each there or not.
  files?: ModelFile[];
};
export type ModelFile = { id: string; label: string; present: boolean; optional: boolean };
// `commands`: the distinct shell commands; `notes`: what Studio shows that is not a command ("downloaded on first
// use"); `sources`: the repositories the files come from.
export type Install = { commands: string[]; notes: string[]; sources: string[] };
export type ModelGroupId = 'image' | 'video' | 'speech' | 'music' | 'sfx' | 'upscale' | 'llm' | 'other';
export type ModelGroup = { id: ModelGroupId; label: string; models: ModelInfo[] };
export type CatalogueSources = {
  caps: Capabilities;
  discover: StudioDiscover;
  sound?: StudioSoundState | undefined;
  providers?: readonly LlmProviderView[] | undefined;
};

export const statusText: Record<ModelStatus, string> = {
  installed: 'Installed',
  partial: 'Partly installed',
  missing: 'Not installed',
  link: 'On disk, needs linking',
  convert: 'Needs converting',
  running: 'Running',
  stopped: 'Not running',
};

// Hard-coded like `enginePrefix`: the word Studio starts each engine's name with (app/discover.py).
const groupPrefixes: [string, ModelGroupId][] = [
  ['Picture', 'image'],
  ['Video', 'video'],
  ['Voice', 'speech'],
  ['Music', 'music'],
  ['Sound', 'sfx'],
  ['Foley', 'sfx'],
];
const groupLabels: Record<ModelGroupId, string> = {
  image: 'Image',
  video: 'Video',
  speech: 'Speech',
  music: 'Music',
  sfx: 'Sound effects',
  upscale: 'Upscale',
  llm: 'LLM',
  other: 'Other',
};
const groupOf = (engine: string): ModelGroupId => groupPrefixes.find(([prefix]) => engine.startsWith(prefix))?.[1] ?? 'other';

const needStatus: Record<string, ModelStatus> = { expected: 'installed', found: 'link', 'needs-conversion': 'convert' };
const statusOf = (need: StudioNeed): ModelStatus => needStatus[need.state] ?? 'missing';
const normal = (name: string | undefined) => (name ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
// "… then run `bash oneshot-setup-spark.sh --sound`." -> the command.
const commandIn = (text: string) => /`([^`]+)`/.exec(text)?.[1];
// Studio's install kinds whose `shown` is a shell command (app/discover.py install_plan()); the others ("lora",
// "first_use", "manual") show a note.
const commandKinds = new Set(['hf', 'oneshot', 'script']);
// The repository in `download`: "hf download fishaudio/drama-3", "… (Comfy-Org/MOSS-Image)", "from huggingface.co/x/y".
const repoIn = (download: string | null | undefined) =>
  /(?:hf download |\(|huggingface\.co\/)([\w.-]+\/[\w.-]+)(?=[\s)]|$)/.exec(download ?? '')?.[1];
const distinct = (items: (string | null | undefined)[]) => [...new Set(items.filter((one): one is string => !!one?.trim()))];

// How to install the parts of `parts` that are not there; undefined when Studio shows nothing for them.
function installOf(parts: readonly StudioNeed[]): Install | undefined {
  const missing = parts.filter((one) => one.state !== 'expected');
  const isCommand = (one: StudioNeed) => commandKinds.has(one.install?.how ?? '');
  const install = {
    commands: distinct(missing.filter(isCommand).map((one) => one.install?.shown)),
    notes: distinct(missing.filter((one) => !isCommand(one)).map((one) => one.install?.shown)),
    sources: distinct(missing.map((one) => repoIn(one.download))),
  };
  return install.commands.length + install.notes.length > 0 ? install : undefined;
}

// The need to install for these parts in one click: a missing required part Studio has an installer for, else a
// missing optional one. Only for a model missing or partly installed (one on disk is linked or converted, not installed).
function needOf(status: ModelStatus, parts: readonly StudioNeed[]): ModelInfo['need'] {
  if (status !== 'missing' && status !== 'partial') return undefined;
  const installable = parts.filter((one) => one.state === 'missing' && commandKinds.has(one.install?.how ?? ''));
  const part = installable.find((one) => !one.optional) ?? installable[0];
  if (part === undefined) return undefined;
  return part.install?.shown ? { id: part.id, command: part.install.shown } : { id: part.id };
}
const filesOf = (parts: readonly StudioNeed[]): ModelFile[] | undefined =>
  parts.length === 0 ? undefined : parts.map((one) => ({ id: one.id, label: one.label, present: one.state === 'expected', optional: one.optional === true }));

// Optional fields only when they have a value: the types are exact (exactOptionalPropertyTypes). `parts`: the files
// it needs, for its install need and its files.
type Extra = Partial<Record<'note' | 'detail' | 'licence', string | null | undefined>> & {
  sizeGb?: number | null | undefined;
  install?: Install | undefined;
  parts?: readonly StudioNeed[];
};
function info(base: Pick<ModelInfo, 'id' | 'label' | 'status'>, { parts = [], ...extra }: Extra): ModelInfo {
  const all = { ...extra, need: needOf(base.status, parts), files: filesOf(parts) };
  const kept = Object.entries(all).filter(
    ([key, value]) => value != null && value !== '' && (key !== 'install' || base.status !== 'installed'),
  );
  return { ...base, ...Object.fromEntries(kept) };
}
// A model's own file and the engine's files that are no model's.
const partsOf = (need: StudioNeed | undefined, engineNeeds: readonly StudioNeed[]) =>
  need === undefined ? [] : [need, ...engineNeeds.filter((one) => one.model == null)];

// Sound effects and foley name their command only inside their reason.
function installFromWhy(why: string): Install | undefined {
  const command = commandIn(why);
  return command === undefined ? undefined : { commands: [command], notes: [], sources: [] };
}

// One model of discover, with the engine's other files: a required one missing makes it partly installed.
function fromModelNeed(need: StudioNeed & { model: string }, engineNeeds: readonly StudioNeed[], licence?: string): ModelInfo {
  const missing = engineNeeds.filter((one) => one.model == null && !one.optional && one.state !== 'expected').length;
  const own = statusOf(need);
  const status = own === 'installed' && missing > 0 ? 'partial' : own;
  return info(
    { id: need.model, label: need.model_metadata?.label ?? need.label, status },
    {
      detail: status === 'partial' ? `${missing} file${missing === 1 ? '' : 's'} it needs ${missing === 1 ? 'is' : 'are'} missing` : undefined,
      sizeGb: need.install?.size_gb,
      licence,
      install: installOf(partsOf(need, engineNeeds)),
      parts: partsOf(need, engineNeeds),
    },
  );
}

// An engine without a model of its own (Whisper, the LoRA hub): one entry counting its files.
function fromEngine(engine: string, needs: readonly StudioNeed[]): ModelInfo {
  const present = needs.filter((one) => one.state === 'expected').length;
  // None there: "needs linking" or "needs converting" when a part says so. Only optional parts missing: installed.
  const none = needs.map(statusOf).find((one) => one !== 'missing') ?? 'missing';
  const required = needs.some((one) => !one.optional && one.state !== 'expected');
  const status: ModelStatus = present === 0 ? none : required ? 'partial' : 'installed';
  const sizes = needs.flatMap((one) => (one.install?.size_gb == null ? [] : [one.install.size_gb]));
  return info(
    { id: engine, label: engine, status },
    {
      note: needs.length > 1 ? `${present} of ${needs.length} parts installed` : undefined,
      sizeGb: sizes.length > 0 ? sizes.reduce((sum, one) => sum + one, 0) : undefined,
      install: installOf(needs),
      parts: needs,
    },
  );
}

// Every model the Models page shows. Image reuses the picker's catalogue (what Studio offers, then what discover
// knows is missing); music and sound effects come from their own states, which name engines discover does not
// list and carry the licences; LLMs from our providers. Groups without a model are left out.
export function modelGroups({ caps, discover, sound, providers }: CatalogueSources): ModelGroup[] {
  const byEngine = Map.groupBy(discover.needs, (need) => need.engine);
  const engineNeeds = (need: StudioNeed) => byEngine.get(need.engine) ?? [];
  const isModel = (need: StudioNeed): need is StudioNeed & { model: string } => typeof need.model === 'string';
  const models = (group: ModelGroupId) => discover.needs.filter(isModel).filter((need) => groupOf(need.engine) === group);

  const pictureNeed = (id: string) => models('image').find((need) => need.model === id);
  const image = (modelCatalogue('image', caps, discover)?.entries ?? []).map((entry) => {
    const need = pictureNeed(entry.id);
    // Files there but not offered: modelCatalogue calls it not installed; here it is partly installed.
    const filed = !entry.installed && need?.state === 'expected';
    const status: ModelStatus = entry.installed ? 'installed' : filed ? 'partial' : need ? statusOf(need) : 'missing';
    return info(
      { id: entry.id, label: entry.label, status },
      {
        note: entry.note,
        detail: filed ? 'Its files are there, but Studio does not offer it' : undefined,
        sizeGb: entry.sizeGb,
        install: installOf(partsOf(need, need ? engineNeeds(need) : [])),
        parts: partsOf(need, need ? engineNeeds(need) : []),
      },
    );
  });

  const video = models('video').map((need) => fromModelNeed(need, engineNeeds(need)));
  const voiceWhy = caps.voice?.available === false ? caps.voice.why : undefined;
  const speech = models('speech').map((need) => ({
    ...fromModelNeed(need, engineNeeds(need), caps.voice?.licence),
    ...(voiceWhy ? { detail: voiceWhy } : {}),
  }));

  // Studio cannot run it: its files may still be there, then it is partly installed.
  const songStatus = (need: StudioNeed | undefined): ModelStatus => {
    const status = need ? statusOf(need) : 'missing';
    return status === 'installed' ? 'partial' : status;
  };
  // A song engine and the discover model of the same name ("MiniMax-Music3"), which brings its size and command.
  const songs = Object.entries(caps.music?.engines ?? {}).map(([id, engine]) => {
    const name = caps.music?.engine_names[id] ?? id;
    const need = models('music').find((one) => [normal(engine.credit), normal(name)].includes(normal(familyOf(one.engine))));
    return {
      need,
      model: info(
        { id, label: name, status: engine.available ? 'installed' : songStatus(need) },
        {
          detail: engine.available ? undefined : engine.why,
          sizeGb: need?.install?.size_gb,
          licence: engine.licence,
          install: installOf(partsOf(need, need ? engineNeeds(need) : [])),
          parts: partsOf(need, need ? engineNeeds(need) : []),
        },
      ),
    };
  });
  const matched = new Set(songs.map((one) => one.need));
  const unmatched = models('music').filter((need) => !matched.has(need));
  const music = [...songs.map((one) => one.model), ...unmatched.map((need) => fromModelNeed(need, engineNeeds(need)))];

  // The models behind Studio's two kinds of sound (app/sound.py): their names, as their licences give them.
  const soundNames: Record<string, string> = { sfx: 'Stable Audio Open', foley: 'MMAudio' };
  const sfx = Object.entries(sound?.kinds ?? {}).map(([id, kind]) =>
    info(
      { id, label: soundNames[id] ?? id, status: kind.ready ? 'installed' : 'missing' },
      {
        detail: kind.ready ? undefined : kind.why,
        licence: kind.licence,
        install: installFromWhy(kind.why),
      },
    ),
  );

  // Studio's upscale methods (`/api/actions`), ready or why not.
  const upscale = caps.actions == null
    ? []
    : upscaleMethods(caps).map((method) =>
        info(
          { id: method.id, label: method.label, status: method.ready ? 'installed' : 'missing' },
          { note: method.note, detail: method.ready ? undefined : method.why, install: method.ready ? undefined : installFromWhy(method.why) },
        ),
      );

  const llm = (providers ?? []).map((one) =>
    info({ id: one.id, label: one.label, status: one.reachable ? 'running' : 'stopped' }, { note: one.model }),
  );

  // Engines without a model of their own: every "other" one, and a video or voice one beside the models.
  const other = [...byEngine]
    .filter(([engine, needs]) => {
      const group = groupOf(engine);
      return group === 'other' || ((group === 'video' || group === 'speech') && !needs.some(isModel));
    })
    .map(([engine, needs]) => ({ group: groupOf(engine), model: fromEngine(engine, needs) }));
  const lone = (group: ModelGroupId) => other.filter((one) => one.group === group).map((one) => one.model);

  const all: [ModelGroupId, ModelInfo[]][] = [
    ['image', image],
    ['video', [...video, ...lone('video')]],
    ['speech', [...speech, ...lone('speech')]],
    ['music', music],
    ['sfx', sfx],
    ['upscale', upscale],
    ['llm', llm],
    ['other', lone('other')],
  ];
  return all.filter(([, list]) => list.length > 0).map(([id, list]) => ({ id, label: groupLabels[id], models: list }));
}
