import type { NodeType } from './nodes';
import { modelParam, nodeOptions, type Choice } from './options';
import type { Capabilities, StudioDiscover, StudioNeed } from './studio';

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
  const pictureModels = new Set(caps.state.image_models.map((model) => model.id));

  const available = offered.map((choice) => {
    const need = needOf(String(choice.value));
    const family = type === 'video' ? qualityFamily(choice.label) : need && familyOf(need.engine);
    return fromChoice(choice, family, need);
  });
  const offeredIds = new Set(available.map((entry) => entry.id));
  const others = needs
    .filter((need) => !offeredIds.has(need.model))
    .map((need) => {
      // A picture model Studio has that an edit cannot use is installed, not missing.
      const installed = need.state === 'expected' && (type !== 'image' || pictureModels.has(need.model));
      if (type === 'video' && installed) return null;
      return fromNeed(need, need.model, installed, installed ? 'Not for edits' : 'Not installed');
    })
    .filter((entry) => entry !== null);
  const entries = [...available, ...others];
  return { param, entries, tags: [...new Set(entries.flatMap((entry) => entry.tags))] };
}
