import type { ModelImage } from '@spark-flow/core';
import { useState, type ReactNode } from 'react';
import { initials } from './tabs';

// Literal class names so Tailwind sees them: a placeholder's glow, in the colour of what the model makes.
export const tints = {
  video: 'from-port-video/45',
  image: 'from-port-image/45',
  audio: 'from-port-audio/40',
  other: 'from-port-text/50',
} as const;
export type Tint = keyof typeof tints;

// No official image (or it did not load): a soft glow and the model's letters on a glass tile.
function Placeholder({ label, tint }: { label: string; tint: Tint }) {
  return (
    <>
      <span className={`absolute inset-0 bg-radial-[at_30%_20%] ${tints[tint]} to-transparent to-70%`} />
      <span className="relative flex size-16 items-center justify-center rounded-2xl border border-white/10 bg-white/5 text-[22px] font-medium tracking-tight text-fg/85 backdrop-blur-sm">
        {initials(label)}
      </span>
    </>
  );
}

// A logo, blurred large behind itself for its colours; a square mark as a tile, a wide wordmark as it is.
function Logo({ image, onError }: { image: ModelImage; onError(): void }) {
  return (
    <>
      <img src={image.src} alt="" aria-hidden className="absolute inset-0 size-full scale-150 object-cover opacity-35 blur-2xl saturate-150" />
      {image.fit === 'mark' ? (
        <img src={image.src} alt="" onError={onError} className="relative size-16 rounded-2xl object-cover shadow-float ring-1 ring-white/10" />
      ) : (
        <img src={image.src} alt="" onError={onError} className="relative max-h-20 w-[82%] object-contain" />
      )}
    </>
  );
}

// A card's header: its official image, calm and fading into the card. `ribbon`: a corner sash ("Uncensored");
// `badge`: a label at the top left ("Active").
export function CardImage({ label, image, tint, ribbon, badge }: { label: string; image?: ModelImage | undefined; tint: Tint; ribbon?: string | undefined; badge?: ReactNode }) {
  const [failed, setFailed] = useState(false);
  const shown = failed ? undefined : image;
  return (
    <div className="relative flex h-36 items-center justify-center overflow-hidden bg-media">
      {shown === undefined ? (
        <Placeholder label={label} tint={tint} />
      ) : shown.fit === 'cover' ? (
        <img src={shown.src} alt="" onError={() => setFailed(true)} className="absolute inset-0 size-full object-cover object-top opacity-90" />
      ) : (
        <Logo image={shown} onError={() => setFailed(true)} />
      )}
      <span className="absolute inset-x-0 bottom-0 h-16 bg-linear-to-t from-node to-transparent" />
      {ribbon && (
        <span className="absolute top-[22px] -right-[42px] w-[150px] rotate-45 bg-danger/85 py-0.5 text-center text-[10px] font-semibold tracking-[0.08em] text-white uppercase shadow-node">
          {ribbon}
        </span>
      )}
      {badge && <span className="absolute top-3 left-3">{badge}</span>}
    </div>
  );
}
