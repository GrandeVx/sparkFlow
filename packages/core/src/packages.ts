import { z } from 'zod';
import { idSchema } from './ids';

// A model package the server downloads from Hugging Face for a video engine: one variant of a family of weights
// (apps/server packages/). The engine whose id is the family runs on its active variant.
export const packageFamilies = ['ltx25', 'tela-h3'] as const;
export const ltxVariants = ['official', 'community', 'uncensored'] as const;
export const telaVariants = ['codecs', 'fl2va-int4', 'fl2va-int8', 'fl2va-bf16', 'ref2va-int4', 'image-int4'] as const;
export const packageVariants = [...ltxVariants, ...telaVariants] as const;
export const packageStates = ['installed', 'not-installed', 'installing', 'failed'] as const;

// `GET /app-api/packages`: each package, where its install is, and whether its engine uses it (`active`).
// `downloaded`: bytes on disk while it installs, or left by an install that stopped (the next one resumes them).
export const packageViewSchema = z.object({
  id: idSchema,
  label: z.string(),
  family: z.enum(packageFamilies),
  variant: z.enum(packageVariants),
  state: z.enum(packageStates),
  sizeBytes: z.number().int().min(0),
  downloaded: z.object({ done: z.number().int().min(0), total: z.number().int().min(0) }).optional(),
  error: z.string().optional(),
  needsToken: z.boolean(),
  licence: z.string(),
  repo: z.string(),
  active: z.boolean(),
});
export type PackageView = z.infer<typeof packageViewSchema>;

// `GET /app-api/hf-token`: whether a Hugging Face token is stored; the token itself is never sent back.
export const hfTokenViewSchema = z.object({ set: z.boolean() });
// `PUT /app-api/hf-token`.
export const hfTokenBodySchema = z.object({ token: z.string().trim().regex(/^[A-Za-z0-9_-]{8,256}$/, 'a Hugging Face token is 8 to 256 letters, digits, _ or -') });
