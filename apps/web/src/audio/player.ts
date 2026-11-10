// The page plays one sound at a time: a player that starts pauses the one that was playing.
type Playable = Pick<HTMLMediaElement, 'pause'>;

let playing: Playable | null = null;

// Call from a media element's `play` event.
export function claim(element: Playable): void {
  if (playing !== null && playing !== element) playing.pause();
  playing = element;
}

// Call from its `pause` and `ended` events, and when it goes away.
export function release(element: Playable): void {
  if (playing === element) playing = null;
}
