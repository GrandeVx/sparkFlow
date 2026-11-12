import { frameAtTime, type FrameAt } from '@spark-flow/core';
import { useEffect, useRef } from 'react';
import { fileUrl } from '../api/studio';

const button =
  'rounded-md px-1.5 py-0.5 font-medium text-fg-muted hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:opacity-50';
const time = (seconds: number) => `${seconds.toFixed(2)} s`;

// Where in the connected clip a Frame node takes its still: a small, muted preview that follows the slider, over the
// clip's length (`duration`, unknown until it is probed), and First and Last. The still itself changes on Run.
export function FrameScrubber({ clip, duration, at, onChange }: { clip: string; duration: number | undefined; at: FrameAt; onChange: (at: FrameAt) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const seconds = at === 'first' ? 0 : at === 'last' ? (duration ?? 0) : at;
  // The preview shows the chosen time once it can; at the very end a browser shows the last frame.
  useEffect(() => {
    const player = video.current;
    if (player !== null && player.readyState > 0) player.currentTime = seconds;
  }, [seconds]);
  return (
    <div className="flex items-center gap-3 border-t border-line px-4 py-3">
      <video
        ref={video}
        src={fileUrl(clip)}
        muted
        playsInline
        preload="metadata"
        onLoadedMetadata={(event) => {
          event.currentTarget.currentTime = seconds;
        }}
        className="aspect-video w-24 shrink-0 rounded-md bg-media object-cover"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <input
          type="range"
          aria-label="Time of the frame in seconds"
          min={0}
          max={duration ?? 0}
          step={0.01}
          value={Math.min(seconds, duration ?? 0)}
          disabled={duration === undefined}
          onChange={(event) => onChange(frameAtTime(Number(event.target.value), duration))}
          className="nodrag w-full accent-fg disabled:opacity-50"
        />
        <div className="flex items-center justify-between text-xs text-fg-subtle tabular-nums">
          <button type="button" aria-pressed={at === 'first'} onClick={() => onChange('first')} className={`${button} ${at === 'first' ? 'text-fg' : ''}`}>
            First
          </button>
          <span>{duration === undefined ? 'Reading the length…' : `${at === 'last' ? 'Last frame' : time(seconds)} of ${time(duration)}`}</span>
          <button type="button" aria-pressed={at === 'last'} onClick={() => onChange('last')} className={`${button} ${at === 'last' ? 'text-fg' : ''}`}>
            Last
          </button>
        </div>
      </div>
    </div>
  );
}
