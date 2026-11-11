import { z } from 'zod';

// Flow, node, edge, job and library ids end up in file names and Studio URLs: keep them to a safe alphabet.
export const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'an id is 1 to 64 letters, digits, _ or -');
export const isoSchema = z.iso.datetime();
