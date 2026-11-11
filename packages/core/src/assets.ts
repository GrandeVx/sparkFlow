import { z } from 'zod';

// Relative to Studio's data folder, served at `/files/<path>`. Studio checks them again (app/server.py `inside()`).
export const assetPathSchema = z
  .string()
  .min(1)
  .refine(
    (path) => !path.startsWith('/') && !/[\\\0]/.test(path) && !path.split('/').includes('..'),
    "a path inside Studio's data folder",
  );

// `consent`: a voice clip whose speaker's consent to clone it was given in the library (a Character node's voice).
export const mediaAssetSchema = z.object({ type: z.enum(['image', 'video', 'audio']), path: assetPathSchema, consent: z.literal(true).optional() });
export const assetSchema = z.union([z.object({ type: z.literal('text'), text: z.string() }), mediaAssetSchema]);
export type MediaAsset = z.infer<typeof mediaAssetSchema>;
export type Asset = z.infer<typeof assetSchema>;

// The suffixes Studio's `/api/upload` accepts, by type (app/server.py VIDEO_SUFFIXES, AUDIO_SUFFIXES, upload()).
export const uploadSuffixes: Record<MediaAsset['type'], readonly string[]> = {
  image: ['.png', '.jpg', '.jpeg', '.webp'],
  video: ['.mp4', '.mov'],
  audio: ['.wav', '.mp3', '.m4a', '.aac', '.flac', '.ogg'],
};

export function assetFromPath(path: string): MediaAsset | null {
  const lower = path.toLowerCase();
  const type = (Object.keys(uploadSuffixes) as MediaAsset['type'][]).find((key) =>
    uploadSuffixes[key].some((suffix) => lower.endsWith(suffix)),
  );
  return type === undefined || !assetPathSchema.safeParse(path).success ? null : { type, path };
}

// A finished job's outputs as assets. A scout also writes a contact sheet of its pictures, which is not a result.
export function assetsFromOutputs(outputs: readonly string[]): MediaAsset[] {
  return outputs
    .filter((path) => !path.endsWith('/sheet.jpg'))
    .flatMap((path) => assetFromPath(path) ?? []);
}
