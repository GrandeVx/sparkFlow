import { z } from 'zod';
import type { Capabilities, StudioLora } from './studio';

// A look on a Video node: a recipe of Studio's LoRA hub, its strength and, when the recipe has styles, one of them.
// Studio adds the trigger word and the style's phrase to the prompt itself (app/loras.py lead()).
export const lookSchema = z.object({ id: z.string().min(1), strength: z.number(), style: z.string().optional() });
// A node's looks: each recipe once.
export const looksSchema = z
  .array(lookSchema)
  .refine((looks) => new Set(looks.map((look) => look.id)).size === looks.length, 'a look is added twice');
export type Look = z.infer<typeof lookSchema>;

// app/loras.py LIMIT: LoRAs on one clip.
export const lookLimit = 4;

// The recipes a Video node offers: installed, usable now, made for clips, and a look for a normal generation (from
// words, or between a first and a last frame). Those that drive an action, a source video or references are not.
export function lookRecipes(caps: Capabilities): StudioLora[] {
  return (caps.loras ?? []).filter(
    (one) =>
      one.installed && one.usable && one.status === 'ready' && (one.target ?? 'video') === 'video' && ['text', 'first-last'].includes(one.needs),
  );
}

// The strengths Studio takes (app/loras.py resolve()): above 0 up to 2 (or the advised top when higher); a slider
// recipe, advised below 0, from its lowest. Never 0.
export function strengthLimits(recipe: StudioLora): [number, number] {
  const [low, high] = recipe.range ?? [0.1, 2];
  return [Math.min(low, 0), Math.max(high, 2)];
}

// The range a look's strength slider covers: the recipe's advised one.
export const strengthRange = (recipe: StudioLora): [number, number] => recipe.range ?? [0.1, 2];

// What the clip holds that a look's rules depend on.
export type Frames = { first: boolean; last: boolean; references: number };

// Whether one of the looks is made to end on the frame it starts from (Studio's `same_first_last`): given a first
// frame only, the clip asks for it again as the last.
export const sameEnds = (looks: readonly Look[], caps: Capabilities) =>
  looks.some((look) => lookRecipes(caps).find((one) => one.id === look.id)?.same_first_last === true);

// Why the node's looks cannot run as connected, in plain words: Studio's own page enforces the first-and-last-frame
// rule; its server refuses the rest. Without Studio's recipes nothing can be said of them but that.
export function lookProblems(looks: readonly Look[], caps: Capabilities, frames: Frames): string[] {
  if (looks.length === 0) return [];
  if (caps.loras === undefined) return ["Could not read Studio's looks"];
  const recipes = lookRecipes(caps);
  const each = looks.flatMap((look, index) => {
    const recipe = recipes.find((one) => one.id === look.id);
    if (recipe === undefined) return [`${look.id} is not a look Studio offers now`];
    if (looks.findIndex((one) => one.id === look.id) !== index) return [`${recipe.name} is added twice`];
    const [low, high] = strengthLimits(recipe);
    const strength = look.strength === 0 || look.strength < low || look.strength > high ? [`${recipe.name}'s strength is from ${low} to ${high}, and not 0`] : [];
    // A look that ends where it starts takes the first frame again when no last one is connected.
    const framed = frames.first && (frames.last || recipe.same_first_last) && frames.references === 0;
    const ends = recipe.needs === 'first-last' && !framed
      ? [recipe.same_first_last ? `${recipe.name} needs a first frame (it ends on the same picture) and no references` : `${recipe.name} needs a first and a last frame and no references`]
      : [];
    return [...strength, ...ends];
  });
  return [...(looks.length > lookLimit ? [`At most ${lookLimit} looks on one clip`] : []), ...each];
}

// The looks as Studio's `loras` job param; a style the recipe does not have is left out.
export function lorasParam(looks: readonly Look[], caps: Capabilities): { id: string; strength: number; style?: string }[] {
  const recipes = lookRecipes(caps);
  return looks.map(({ id, strength, style }) => {
    const styled = style !== undefined && recipes.find((one) => one.id === id)?.styles[style] !== undefined;
    return styled ? { id, strength, style } : { id, strength };
  });
}
