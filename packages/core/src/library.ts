import { z } from 'zod';
import { assetFromPath, assetPathSchema } from './assets';
import { idSchema, isoSchema } from './ids';

// The library: characters and places kept apart from any flow, which Character and Place nodes point to.
export const libraryKinds = ['character', 'place'] as const;
export type LibraryKind = (typeof libraryKinds)[number];

// A character's three reference pictures: a face close-up, the outfit from the front, the outfit from the back. A
// place has one plate. In this order a node gives them: the first is the one a video declares the subject by.
export const librarySlots = { character: ['face', 'front', 'back'], place: ['plate'] } as const;
export type CharacterSlot = (typeof librarySlots.character)[number];
export type PlaceSlot = (typeof librarySlots.place)[number];
export type LibrarySlot = CharacterSlot | PlaceSlot;

const typed = (type: 'image' | 'audio') =>
  assetPathSchema.refine((path) => assetFromPath(path)?.type === type, `a path to ${type === 'image' ? 'a picture' : 'a sound'}`);
const picture = typed('image');

const entryFields = {
  id: idSchema,
  name: z.string().trim().min(1).max(200),
  // One sentence used in prompts: who they are and what they wear, or what the place is.
  description: z.string().max(2000),
  // Counts saves by the client; a save naming an older rev is refused.
  rev: z.number().int().min(0),
  updatedAt: isoSchema,
};

export const characterSchema = z.object({
  ...entryFields,
  pictures: z.partialRecord(z.enum(librarySlots.character), picture),
  // Pictures picked for or uploaded into a slot before, newest last. Generated ones are also kept as the slot's takes.
  history: z.partialRecord(z.enum(librarySlots.character), z.array(picture)).default({}),
  // A voice to clone, and the clip the user's consent was given for (as a Text to Speech node keeps it): another
  // clip has none.
  voice: z.object({ path: typed('audio'), consent: assetPathSchema.optional() }).optional(),
});
export type Character = z.infer<typeof characterSchema>;

export const placeSchema = z.object({
  ...entryFields,
  pictures: z.partialRecord(z.enum(librarySlots.place), picture),
  history: z.partialRecord(z.enum(librarySlots.place), z.array(picture)).default({}),
});
export type Place = z.infer<typeof placeSchema>;
export type LibraryEntry = Character | Place;

const allSlots = [...librarySlots.character, ...librarySlots.place] as const;

// What a Character or Place node keeps of its entry: enough to run as it was when the entry changes or is deleted.
// `updatedAt` is the entry's, to tell that the library has changed since. A snapshot made before pictures were kept
// by slot (a list in slot order) is read that way.
export const entrySnapshotSchema = z.preprocess(
  (value) => {
    if (typeof value !== 'object' || value === null || !('pictures' in value) || !Array.isArray(value.pictures)) return value;
    const slots: readonly string[] = 'kind' in value && value.kind === 'place' ? librarySlots.place : librarySlots.character;
    return { ...value, pictures: Object.fromEntries(value.pictures.map((path: unknown, i: number) => [slots[i] ?? `extra${i}`, path])) };
  },
  z.object({
    kind: z.enum(libraryKinds),
    id: idSchema,
    name: z.string(),
    description: z.string(),
    pictures: z.partialRecord(z.enum(allSlots), picture),
    // Present only with the consent given in the library for this clip (see snapshotOf).
    voice: typed('audio').optional(),
    updatedAt: isoSchema,
  }),
);
export type EntrySnapshot = z.infer<typeof entrySnapshotSchema>;

// The pictures of an entry or a snapshot, in slot order (see librarySlots).
export function picturesOf(kind: LibraryKind, pictures: Partial<Record<LibrarySlot, string>>): string[] {
  return librarySlots[kind].flatMap((slot) => {
    const path = pictures[slot];
    return path === undefined ? [] : [path];
  });
}

// The slot whose picture stands in for a character's missing face (the first a video declares it by), or null when
// it has a face or no picture at all.
export function faceStandIn(kind: LibraryKind, pictures: Partial<Record<LibrarySlot, string>>): LibrarySlot | null {
  if (kind !== 'character' || pictures.face !== undefined) return null;
  return librarySlots.character.find((slot) => pictures[slot] !== undefined) ?? null;
}

// The node's copy of `entry`. A voice comes only with the consent given in the library for that clip.
export function snapshotOf(kind: LibraryKind, entry: LibraryEntry): EntrySnapshot {
  const voice = 'voice' in entry && entry.voice?.consent === entry.voice?.path ? entry.voice?.path : undefined;
  return {
    kind,
    id: entry.id,
    name: entry.name,
    description: entry.description,
    pictures: { ...entry.pictures },
    ...(voice === undefined ? {} : { voice }),
    updatedAt: entry.updatedAt,
  };
}
