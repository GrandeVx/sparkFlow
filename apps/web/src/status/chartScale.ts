// The maths of the Status page's charts, in the SVG's own units: `t` in seconds, `v` in the series' unit.
export type Sample = { t: number; v: number | null | undefined };
export type Frame = { from: number; to: number; min: number; max: number; width: number; height: number };

const round = (n: number) => Math.round(n * 10) / 10;

// The samples as points; a missing reading breaks the line in two. Values outside min..max are clamped.
export function segments(samples: readonly Sample[], { from, to, min, max, width, height }: Frame): [number, number][][] {
  const x = (t: number) => round(((t - from) / (to - from)) * width);
  const y = (v: number) => round(height - ((Math.min(max, Math.max(min, v)) - min) / (max - min)) * height);
  const runs: [number, number][][] = [];
  let current: [number, number][] = [];
  for (const { t, v } of samples.filter((one) => one.t >= from && one.t <= to).toSorted((a, b) => a.t - b.t)) {
    if (v == null || !Number.isFinite(v)) {
      if (current.length > 0) runs.push(current);
      current = [];
    } else current = [...current, [x(t), y(v)]];
  }
  return current.length > 0 ? [...runs, current] : runs;
}

// The line's path, and the area under it down to the frame's floor.
export function paths(samples: readonly Sample[], frame: Frame): { line: string; area: string } {
  const runs = segments(samples, frame);
  const line = runs.map((run) => run.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x} ${y}`).join(' ')).join(' ');
  const area = runs
    .map((run) => {
      const first = run[0];
      const last = run.at(-1);
      return first && last ? `M${first[0]} ${frame.height} ${run.map(([x, y]) => `L${x} ${y}`).join(' ')} L${last[0]} ${frame.height} Z` : '';
    })
    .join(' ');
  return { line, area };
}

// The smallest 1, 2 or 5 times a power of ten at or above `value` (and above `floor`): a readable top of axis.
export function niceCeil(value: number, floor = 1): number {
  const target = Math.max(value, floor);
  const power = 10 ** Math.floor(Math.log10(target));
  return ([1, 2, 5, 10].map((step) => step * power).find((step) => step >= target) ?? 10 * power);
}
