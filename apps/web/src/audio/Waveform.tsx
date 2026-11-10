import { useEffect, useRef, useState } from 'react';
import { waveform } from './peaks';

const BARS = 64;

// The sound at `url` drawn as bars, the part played (`progress`, 0 to 1) brighter. It is fetched only once it
// scrolls into view; until then, and if it cannot be read, a dotted line. Pressing it seeks.
export function Waveform({ url, progress, onSeek }: { url: string; progress: number; onSeek: (fraction: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [peaks, setPeaks] = useState<number[] | null>(null);

  useEffect(() => {
    const element = box.current;
    if (element === null) return;
    let live = true;
    const seen = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      seen.disconnect();
      waveform(url, BARS).then(
        (read) => live && setPeaks(read),
        (error: unknown) => console.error(`[audio] drawing ${url} failed:`, error),
      );
    });
    seen.observe(element);
    return () => {
      live = false;
      seen.disconnect();
    };
  }, [url]);

  return (
    <div
      ref={box}
      aria-hidden
      onClick={(event) => {
        const { left, width } = event.currentTarget.getBoundingClientRect();
        onSeek(Math.min(1, Math.max(0, (event.clientX - left) / width)));
      }}
      className="nodrag h-6 min-w-0 flex-1 cursor-pointer"
    >
      <svg viewBox={`0 0 ${BARS * 3} 24`} preserveAspectRatio="none" className="size-full">
        {(peaks ?? Array.from({ length: BARS }, () => 0)).map((peak, i) => {
          const height = Math.max(1.5, peak * 22);
          return (
            <rect
              key={i}
              x={i * 3}
              y={(24 - height) / 2}
              width={1.6}
              height={height}
              rx={0.8}
              fill={i / BARS < progress ? 'var(--color-fg)' : 'var(--color-fg-subtle)'}
            />
          );
        })}
      </svg>
    </div>
  );
}
