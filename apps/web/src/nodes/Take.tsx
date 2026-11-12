import type { Generation, MediaAsset } from '@spark-flow/core';
import { Check, CircleAlert, CircleSlash, Download, Ellipsis, Pause, Play, Scissors, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { fileUrl } from '../api/studio';
import { release } from '../audio/player';
import { Waveform } from '../audio/Waveform';
import { download } from '../canvas/nodeActions';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '../ui/Menu';
import { Tooltip } from '../ui/Tooltip';
import { oneAtATime } from './Media';

const small =
  'nodrag flex size-7 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none data-[state=open]:bg-hover';

const clock = (seconds: number) => {
  const whole = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};

// `onTrim`: a Trim node cutting this take, which becomes the node's output (what a Trim node is fed).
type Props = { take: Generation; number: number; output: boolean; onChoose: () => void; onDelete: () => void; onTrim: () => void };

// One take of an audio node: play, time, waveform, download and more; the node's output is marked. A failed or
// cancelled take says so instead.
export function Take({ take, number, output, onChoose, onDelete, onTrim }: Props) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [length, setLength] = useState(0);
  // Played at least once: a file too large to draw unasked is drawn then.
  const [played, setPlayed] = useState(false);
  const asset = take.assets.find((one): one is MediaAsset => one.type === 'audio');

  const more = (
    <Menu>
      <MenuTrigger asChild>
        <button type="button" aria-label={`More for take ${number}`} className={small}>
          <Ellipsis className="size-4" strokeWidth={1.75} />
        </button>
      </MenuTrigger>
      <MenuContent align="end">
        {asset && (
          <MenuItem icon={<Check />} disabled={output} onSelect={onChoose}>
            Use as output
          </MenuItem>
        )}
        {asset && (
          <MenuItem icon={<Scissors />} onSelect={onTrim}>
            Trim
          </MenuItem>
        )}
        {asset && (
          <MenuItem icon={<Download />} onSelect={() => download(asset, '')}>
            Download
          </MenuItem>
        )}
        <MenuItem icon={<Trash2 />} onSelect={onDelete}>
          Delete take
        </MenuItem>
      </MenuContent>
    </Menu>
  );

  if (asset === undefined) {
    const cancelled = take.status === 'cancelled';
    const Icon = cancelled ? CircleSlash : CircleAlert;
    return (
      <li className="flex h-10 items-center gap-2.5 px-3 text-[13px]">
        <Icon className={`size-4 shrink-0 ${cancelled ? 'text-fg-subtle' : 'text-danger'}`} strokeWidth={1.75} />
        <span className="min-w-0 flex-1 truncate text-fg-muted select-text" title={take.error}>
          {cancelled ? 'Cancelled' : `Failed${take.error ? `: ${take.error}` : ''}`}
        </span>
        {more}
      </li>
    );
  }

  const url = fileUrl(asset.path);
  const toggle = () => {
    const element = audio.current;
    if (element === null) return;
    if (element.paused) void element.play().catch((error: unknown) => console.error('[audio] playing failed:', error));
    else element.pause();
  };

  return (
    <li
      aria-current={output ? 'true' : undefined}
      onClick={(event) => event.target === event.currentTarget && onChoose()}
      className={`flex h-10 items-center gap-2 px-2 ${output ? 'bg-white/[0.06]' : ''}`}
    >
      <audio
        ref={audio}
        src={url}
        preload="metadata"
        onPlay={(event) => {
          oneAtATime.onPlay(event);
          setPlaying(true);
          setPlayed(true);
        }}
        onPause={(event) => {
          oneAtATime.onPause(event);
          setPlaying(false);
        }}
        onEnded={(event) => {
          release(event.currentTarget);
          setPlaying(false);
          setTime(0);
        }}
        onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
        onLoadedMetadata={(event) => setLength(event.currentTarget.duration)}
      />
      <button
        type="button"
        aria-label={`${playing ? 'Pause' : 'Play'} take ${number}`}
        onClick={toggle}
        className="nodrag flex size-7 shrink-0 items-center justify-center rounded-full bg-light text-on-light hover:opacity-90 focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none"
      >
        {playing ? <Pause className="size-3.5 fill-current" strokeWidth={0} /> : <Play className="ml-0.5 size-3.5 fill-current" strokeWidth={0} />}
      </button>
      <span className="w-9 shrink-0 text-xs font-medium text-fg tabular-nums">{clock(playing || time > 0 ? time : length)}</span>
      <Waveform
        url={url}
        progress={length > 0 ? time / length : 0}
        played={played}
        onSeek={(fraction) => {
          const element = audio.current;
          if (element && length > 0) element.currentTime = fraction * length;
        }}
      />
      {output ? (
        <Tooltip label="This take is the node's output">
          <span role="img" aria-label="Output" tabIndex={0} className={small}>
            <Check className="size-4 text-fg" strokeWidth={2} />
          </span>
        </Tooltip>
      ) : (
        <Tooltip label="Use as output">
          <button type="button" aria-label={`Use take ${number} as output`} onClick={onChoose} className={`${small} text-fg-subtle`}>
            <Check className="size-4" strokeWidth={1.5} />
          </button>
        </Tooltip>
      )}
      <Tooltip label="Download">
        <a href={url} download={asset.path.split('/').at(-1)} aria-label={`Download take ${number}`} className={small}>
          <Download className="size-4" strokeWidth={1.75} />
        </a>
      </Tooltip>
      {more}
    </li>
  );
}
