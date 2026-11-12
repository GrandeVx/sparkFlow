import { frameAtTime, type MediaAsset } from '@spark-flow/core';
import { Aperture, CircleAlert, CircleSlash, type LucideIcon } from 'lucide-react';
import { useRef, type Ref, type SyntheticEvent } from 'react';
import { fileUrl } from '../api/studio';
import { claim, release } from '../audio/player';
import { useCanvas } from '../canvas/store';
import { runNode } from '../run/runs';
import { Picture } from './Picture';
import { useThumb } from './thumbs';
import { Tooltip } from '../ui/Tooltip';

// A player's events that keep one sound playing at a time on the page.
export const oneAtATime = {
  onPlay: (event: SyntheticEvent<HTMLMediaElement>) => claim(event.currentTarget),
  onPause: (event: SyntheticEvent<HTMLMediaElement>) => release(event.currentTarget),
};

// Wide enough for a node's width on a sharp screen at 100% and more.
const PICTURE_WIDTH = 1024;

// `frameFrom`: the node showing a clip, which offers "Use this frame" on its player.
export function Media({ asset, frameFrom }: { asset: MediaAsset; frameFrom?: string }) {
  const src = fileUrl(asset.path);
  switch (asset.type) {
    case 'image':
      return <Picture path={asset.path} width={PICTURE_WIDTH} className="block max-h-[560px] w-full bg-media object-contain" />;
    case 'video':
      return frameFrom === undefined ? <Video path={asset.path} /> : <FramedVideo path={asset.path} from={frameFrom} />;
    case 'audio':
      return (
        <div className="bg-media px-3 py-3">
          <audio src={src} controls preload="metadata" {...oneAtATime} className="nodrag h-9 w-full" />
        </div>
      );
  }
}

// A player shows its clip's first frame as a thumb (thumbs.ts) and reads nothing of the clip until it is played; without
// a thumb, it reads the clip's start for its first frame and length.
function Video({ path, video }: { path: string; video?: Ref<HTMLVideoElement> }) {
  const poster = useThumb(path, PICTURE_WIDTH);
  return (
    <video
      ref={video}
      src={fileUrl(path)}
      poster={poster ?? undefined}
      controls
      loop
      playsInline
      preload={poster === null ? 'metadata' : 'none'}
      {...oneAtATime}
      className="nodrag block max-h-[560px] w-full bg-media"
    />
  );
}

// A clip with "Use this frame" over its player (on hover or focus): a Frame node beside the clip's node, taking the
// still where the player is (the last frame at its end), which runs at once.
function FramedVideo({ path, from }: { path: string; from: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const take = () => {
    const player = video.current;
    if (player === null) return;
    const duration = Number.isFinite(player.duration) ? player.duration : undefined;
    void runNode(useCanvas.getState().addFrame(from, frameAtTime(player.currentTime, duration)));
  };
  return (
    <div className="group/player relative">
      <Video path={path} video={video} />
      <Tooltip label="Use this frame">
        <button
          type="button"
          aria-label="Use this frame"
          onClick={take}
          className="nodrag absolute right-2.5 bottom-12 flex size-8 items-center justify-center rounded-lg bg-black/60 text-fg opacity-0 backdrop-blur-md transition-opacity group-hover/player:opacity-100 hover:bg-black/75 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none [@media(hover:none)]:opacity-100"
        >
          <Aperture className="size-4" strokeWidth={1.75} />
        </button>
      </Tooltip>
    </div>
  );
}

export function MediaEmpty({ icon: Icon, text }: { icon: LucideIcon; text: string }) {
  return (
    <div className="flex aspect-video flex-col items-center justify-center gap-2 bg-media text-[13px] text-fg-subtle">
      <Icon className="size-5" strokeWidth={1.5} />
      {text}
    </div>
  );
}

// A run that left no media: what went wrong, in Studio's words.
export function RunFailed({ cancelled, error }: { cancelled: boolean; error: string | undefined }) {
  const Icon = cancelled ? CircleSlash : CircleAlert;
  return (
    <div className="flex aspect-video flex-col items-center justify-center gap-2 bg-media px-8 text-center text-[13px]">
      <Icon className={`size-5 ${cancelled ? 'text-fg-subtle' : 'text-danger'}`} strokeWidth={1.5} />
      <span className="font-medium text-fg">{cancelled ? 'This run was cancelled' : 'This run failed'}</span>
      {error && <span className="nowheel max-h-24 overflow-y-auto text-fg-muted select-text">{error}</span>}
    </div>
  );
}
