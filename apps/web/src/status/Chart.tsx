import { paths, type Sample } from './chartScale';

const W = 300;
const H = 100;

// A small line chart of the last `window` seconds up to `to`, from `min` to `max`, drawn in `color` (a token).
// `guide`: a dashed level with its name (the memory guard).
export function Chart({
  samples,
  to,
  window,
  min,
  max,
  unit,
  color,
  guide,
}: {
  samples: readonly Sample[];
  to: number;
  window: number;
  min: number;
  max: number;
  unit: string;
  color: string;
  guide?: { value: number; label: string } | undefined;
}) {
  const frame = { from: to - window, to, min, max, width: W, height: H };
  const { line, area } = paths(samples, frame);
  const guideY = guide && H - ((guide.value - min) / (max - min)) * H;
  const label = 'text-[11px] leading-none text-fg-subtle tabular-nums';
  return (
    <div className="mt-4">
      <div className="flex gap-2">
        <div className={`${label} flex h-24 w-9 shrink-0 flex-col justify-between text-right`}>
          <span>
            {max}
            {unit}
          </span>
          <span>
            {min}
            {unit}
          </span>
        </div>
        <div className="relative h-24 flex-1" style={{ color }}>
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible" aria-hidden>
            {[0, H / 2, H].map((y) => (
              <line key={y} x1={0} x2={W} y1={y} y2={y} stroke="var(--color-line)" vectorEffect="non-scaling-stroke" />
            ))}
            {guideY !== undefined && (
              <line x1={0} x2={W} y1={guideY} y2={guideY} stroke="var(--color-fg-subtle)" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
            )}
            <path d={area} fill="currentColor" fillOpacity={0.12} />
            <path d={line} fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          </svg>
          {guide && guideY !== undefined && (
            <span className={`${label} absolute right-0 -translate-y-full pb-1`} style={{ top: `${(guideY / H) * 100}%` }}>
              {guide.label}
            </span>
          )}
        </div>
      </div>
      <div className={`${label} mt-2 ml-11 flex justify-between`}>
        <span>{Math.round(window / 60)} min ago</span>
        <span>now</span>
      </div>
    </div>
  );
}
