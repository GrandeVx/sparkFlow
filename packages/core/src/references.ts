import type { ResolvedEdge } from './inputs';

// A Video node's reference pictures declared the way Studio's Slate declares a cast and a place (app/slate.py
// bible_pictures(), v4.4.1), for its `POST /api/compose` (app/server.py compose_references()): each subject is
// `<Subject N>` in `<Picture N>`, so the subjects' first pictures come first, in edge order: a Character node's
// first picture (its face) with its name and description, and each picture of any other node as a subject of its
// own, which Studio calls "the main subject". Then each character's other pictures, as "another view" of it, and
// last a place's pictures (at most 2, as Slate), with the definition lines Slate writes for them.
export type Declared = {
  // The `references` of the job, in the order declared.
  pictures: string[];
  // Compose's `subjects`: one per subject picture, empty for "the main subject".
  subjects: string[];
  // Compose's `definitions`: the lines for the further pictures.
  definitions: string[];
  // Each place, as a sentence that opens the scene (Slate's `where`).
  places: string[];
  // What a mention of each refs edge reads as.
  labels: Record<string, string>;
};

const looks = 'the identity, face, hair, clothing and colours';
const setting = 'the setting, architecture and light';
// A name or description from the library, as it may go into Studio's structured prompt: on one line, without the
// prompt's own tags (`<Subject 1>`, `<Picture 2>`, `[Shot 1]`) or section headers (`retention_analysis:`), so it cannot
// declare a picture or open a section of its own.
const sections = /\b(subject_definitions|summary|retention_analysis|detailed_description|overall_soundscape)\s*:/gi;
const tags = /<\s*(subject|picture|video|audio)\s*\d*\s*>|\[\s*shot\s*\d*\s*\]/gi;
export const libraryWords = (text: string) => text.replace(tags, ' ').replace(sections, ' ').replace(/\s+/g, ' ').trim();
const trimmed = (text: string) => libraryWords(text).replace(/[.\s]+$/, '');
// A description read after a name ("Mara, a woman in…"): its first word lower case, unless it is a name or an acronym.
const continued = (text: string) => (/^[A-Z][a-z ]/.test(text) && /^(A|An|The)\b/.test(text) ? text[0]?.toLowerCase() + text.slice(1) : text);

// Null when no Character or Place node gives a reference picture, or when only places do: a picture alone is the
// shot's subject to the model (Slate declares a place only beside someone pictured), so the clip runs as before.
export function declareReferences(edges: readonly ResolvedEdge[]): Declared | null {
  const refs = edges.filter((edge) => edge.port === 'refs');
  const paths = (edge: ResolvedEdge) => edge.assets.flatMap((asset) => (asset.type === 'image' ? [asset.path] : []));
  const entries = refs.filter((edge) => edge.from.type === 'character' || edge.from.type === 'place');
  if (entries.length === 0 || refs.every((edge) => edge.from.type === 'place')) return null;
  const pictures: string[] = [];
  const subjects: string[] = [];
  const labels: Record<string, string> = {};
  const more: { path: string; note: string; keep: string; edge: string }[] = [];
  for (const edge of refs) {
    const [first, ...rest] = paths(edge);
    const { entry } = edge.from;
    if (edge.from.type === 'place') continue;
    if (edge.from.type === 'character' && first !== undefined) {
      pictures.push(first);
      subjects.push([trimmed(entry?.name ?? ''), continued(trimmed(entry?.description ?? ''))].filter((part) => part !== '').join(', '));
      labels[edge.id] = `<Subject ${subjects.length}>`;
      const name = trimmed(entry?.name ?? '') || 'this person';
      more.push(...rest.map((path) => ({ path, note: `another view of <Subject ${subjects.length}>: the look of ${name}`, keep: looks, edge: edge.id })));
    } else {
      labels[edge.id] = paths(edge)
        .map((path) => {
          pictures.push(path);
          subjects.push('');
          return `<Picture ${pictures.length}>`;
        })
        .join(' and ');
    }
  }
  const plates = entries
    .filter((edge) => edge.from.type === 'place')
    .flatMap((edge) => {
      const name = trimmed(edge.from.entry?.name ?? '') || 'the location';
      return paths(edge).slice(0, 2).map((path) => ({ path, note: `the place: ${name}`, keep: setting, edge: edge.id }));
    });
  const definitions: string[] = [];
  for (const { path, note, keep, edge } of [...more, ...plates]) {
    if (pictures.includes(path)) {
      labels[edge] ??= `<Picture ${pictures.indexOf(path) + 1}>`;
      continue;
    }
    pictures.push(path);
    const number = pictures.length;
    definitions.push(`<Picture ${number}> is ${note}; ${keep} shown in <Picture ${number}> are kept.`);
    labels[edge] ??= `<Picture ${number}>`;
  }
  const places = entries.flatMap((edge) => {
    const entry = edge.from.type === 'place' ? edge.from.entry : undefined;
    const said = entry === undefined ? '' : [trimmed(entry.name), trimmed(entry.description)].filter((part) => part !== '').join(': ');
    return said === '' ? [] : [`${said}.`];
  });
  return { pictures, subjects, definitions, places, labels };
}
