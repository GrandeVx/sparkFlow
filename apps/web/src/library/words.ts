import type { LibraryKind, LibrarySlot } from '@spark-flow/core';
import { MapPin, UserRound, type LucideIcon } from 'lucide-react';

// How each kind of entry and each picture slot is named on the pages and the nodes.
export const kindWords: Record<LibraryKind, { one: string; many: string; path: string; icon: LucideIcon; describe: string }> = {
  character: {
    one: 'character',
    many: 'Characters',
    path: '/characters',
    icon: UserRound,
    describe: 'One sentence: who they are and what they wear. It goes into every prompt they appear in.',
  },
  place: {
    one: 'place',
    many: 'Places',
    path: '/places',
    icon: MapPin,
    describe: 'One sentence: what the place is, its light and its time of day.',
  },
};

export const slotWords: Record<LibrarySlot, { label: string; hint: string; made: string }> = {
  face: { label: 'Face', hint: 'Head and shoulders, facing the camera', made: 'From the description' },
  front: { label: 'Front', hint: 'The outfit from the front, full body', made: 'From the face' },
  back: { label: 'Back', hint: 'The outfit from behind, full body', made: 'Turned from the front' },
  plate: { label: 'Plate', hint: 'The empty place, wide, at eye level', made: 'From the description' },
};
