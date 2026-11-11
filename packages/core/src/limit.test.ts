import { describe, expect, it } from 'vitest';
import { limiter } from './limit';

describe('limiter', () => {
  it('runs at most the given number of tasks at a time, all of them in the end', async () => {
    const limited = limiter(2);
    let now = 0;
    let most = 0;
    const task = (value: number) => async () => {
      now += 1;
      most = Math.max(most, now);
      for (let tick = 0; tick < 5; tick += 1) await Promise.resolve();
      now -= 1;
      if (value === 3) throw new Error('three');
      return value;
    };
    const results = await Promise.allSettled([1, 2, 3, 4, 5].map((value) => limited(task(value))));
    expect(most).toBe(2);
    expect(results.map((one) => (one.status === 'fulfilled' ? one.value : 'failed'))).toEqual([1, 2, 'failed', 4, 5]);
  });
});
