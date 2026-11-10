import { useEffect, useRef, useState } from 'react';
import { waveform } from './peaks';

const BARS = 64;
const flat = Array.from({ length: BARS }, () => 0);

// The sound at `url` drawn as bars, the part played (`progress`, 0 to 1) brighter. It is read once it scrolls into
// view (a large file once it is `played`); until then, and if it cannot be read, a flat line. Pressing it seeks.
export function Waveform({ url, progress, played, onSeek }: { url: string; progress: number; played: boolean; onSeek: (fraction: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [peaks, setPeaks] = useState<number[] | null>(null);

  useEffect(() => {
    const element = box.current;
    if (element === null || peaks !== null) return;
    const stop = new AbortController();
    const seen = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      seen.disconnect();
      waveform(url, stop.signal, played).then(
        (read) => read && setPeaks(read),
        (error: unknown) => console.error(`[audio] drawing ${url} failed:`, error),
      );
    });
    seen.observe(element);
    return () => {
      seen.disconnect();
      stop.abort();
    };
  }, [url, played, peaks]);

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
        {(peaks ?? flat).map((peak, i) => {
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
