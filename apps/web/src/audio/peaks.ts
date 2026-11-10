// The loudest sample of each of `bars` equal slices of `samples`, scaled so the loudest slice is 1.
export function peaks(samples: ArrayLike<number>, bars: number): number[] {
  if (samples.length === 0 || bars <= 0) return [];
  const size = samples.length / bars;
  const raw = Array.from({ length: bars }, (_, bar) => {
    let peak = 0;
    const end = Math.min(samples.length, Math.ceil((bar + 1) * size));
    for (let i = Math.floor(bar * size); i < end; i++) peak = Math.max(peak, Math.abs(samples[i] ?? 0));
    return peak;
  });
  const loudest = Math.max(...raw);
  return loudest === 0 ? raw : raw.map((peak) => peak / loudest);
}

// Decoded at a low rate: enough for a picture of the sound, a fraction of the memory of a full decode.
const RATE = 8000;
const BARS = 64;
// At most this many files are fetched and decoded at once; the rest wait their turn.
const AT_ONCE = 2;
// A larger file is drawn only once it is played (see waveform's `force`).
export const LARGE = 8 * 1024 * 1024;

// Peaks per file, for the page's lifetime.
const drawn = new Map<string, number[]>();
let running = 0;
const queue: (() => void)[] = [];

const turn = () => (running < AT_ONCE ? ((running += 1), Promise.resolve()) : new Promise<void>((go) => queue.push(go)));
const done = () => {
  const next = queue.shift();
  if (next) next();
  else running -= 1;
};

// The waveform of the sound at `url` (BARS peaks), fetched and decoded in turn. Null when the file is larger than
// LARGE and not `force`d, or when `signal` aborted (its take went away). Rejects when the file cannot be read.
export async function waveform(url: string, signal: AbortSignal, force = false): Promise<number[] | null> {
  const known = drawn.get(url);
  if (known) return known;
  await turn();
  try {
    if (signal.aborted) return null;
    const res = await fetch(url, { signal });
    if (!res.ok) throw new Error(`${url} answered ${res.status}`);
    if (!force && Number(res.headers.get('content-length')) > LARGE) {
      await res.body?.cancel();
      return null;
    }
    const data = await res.arrayBuffer();
    if (signal.aborted) return null;
    const audio = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(data);
    const read = peaks(audio.getChannelData(0), BARS);
    drawn.set(url, read);
    return read;
  } catch (error) {
    if (signal.aborted) return null;
    throw error;
  } finally {
    done();
  }
}
