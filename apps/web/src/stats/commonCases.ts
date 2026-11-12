import { ltxFps, type RunFacts, type StatsGroup } from '@spark-flow/core';

const sizeText = (facts: RunFacts) => (facts.width === undefined || facts.height === undefined ? undefined : `${facts.width}x${facts.height}`);
const withSeconds = (facts: RunFacts, seconds: number): RunFacts => ({
  ...facts,
  seconds,
  ...(facts.frames === undefined ? {} : { frames: seconds * ltxFps + 1 }),
});

// The common cases an engine's estimate line names, from its most-run work: a 10 s clip at its usual size, one
// picture, a 5 s clip upscaled, one answer. Each with its words.
export function commonCases(groups: readonly StatsGroup[]): { facts: RunFacts; words: string }[] {
  // The size most run at (the larger on a tie), and of its groups the most run.
  const runsAt = (size: string | undefined) => groups.filter((group) => sizeText(group.facts) === size).reduce((sum, group) => sum + group.all.runs, 0);
  const [top] = groups.toSorted((a, b) => runsAt(sizeText(b.facts)) - runsAt(sizeText(a.facts)) || (b.band ?? 0) - (a.band ?? 0) || b.all.runs - a.all.runs);
  if (top === undefined) return [];
  const { facts } = top;
  const size = sizeText(facts);
  if (top.kind === 'video') return size === undefined ? [] : [{ facts: withSeconds(facts, 10), words: `a 10 s clip at ${size}` }];
  if (top.kind === 'picture') return size === undefined ? [] : [{ facts: { ...facts, count: 1 }, words: `one ${facts.kind === 'edit' ? 'edit' : 'picture'} at ${size}` }];
  if (top.kind === 'upscale') {
    const input = facts.input;
    if (input?.width === undefined || input.height === undefined) return [];
    const target = facts.scale === undefined ? `to ${facts.megapixels ?? '?'} MP` : `${facts.scale}x`;
    return [{ facts: { ...facts, input: { ...input, seconds: 5 } }, words: `a 5 s clip at ${input.width}x${input.height}, ${target}` }];
  }
  if (top.kind === 'llm') return [{ facts: { ...facts, kind: 'llm' }, words: 'one answer' }];
  return [];
}
