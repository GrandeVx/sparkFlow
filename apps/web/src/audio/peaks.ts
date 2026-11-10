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
const cache = new Map<string, Promise<number[]>>();

// The waveform of the sound at `url`, fetched and decoded once per page.
export function waveform(url: string, bars: number): Promise<number[]> {
  const key = `${bars} ${url}`;
  const known = cache.get(key);
  if (known) return known;
  const made = fetch(url)
    .then((res) => {
      if (!res.ok) throw new Error(`${url} answered ${res.status}`);
      return res.arrayBuffer();
    })
    .then((data) => new OfflineAudioContext(1, 1, RATE).decodeAudioData(data))
    .then((audio) => peaks(audio.getChannelData(0), bars));
  // A failed read may work later.
  made.catch(() => cache.delete(key));
  cache.set(key, made);
  return made;
}
