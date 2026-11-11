import { describe, expect, it } from 'vitest';
import { relativeTime } from './relativeTime';

const now = Date.parse('2026-11-11T12:00:00.000Z');
const ago = (ms: number) => new Date(now - ms).toISOString();

describe('relativeTime', () => {
  it('counts minutes, hours and days, rounding down', () => {
    expect(relativeTime(ago(20_000), now)).toBe('Just now');
    expect(relativeTime(ago(5 * 60_000 + 59_000), now)).toBe('5m ago');
    expect(relativeTime(ago(7 * 3_600_000 + 1), now)).toBe('7h ago');
    expect(relativeTime(ago(3 * 86_400_000), now)).toBe('3d ago');
  });

  it('gives the date after a week, with the year only when it is another, and copes with a skewed clock', () => {
    expect(relativeTime('2026-11-01T12:00:00.000Z', now)).toBe('Nov 1');
    expect(relativeTime('2025-11-01T12:00:00.000Z', now)).toBe('Nov 1, 2025');
    expect(relativeTime(new Date(now + 5000).toISOString(), now)).toBe('Just now');
    expect(relativeTime('not a date', now)).toBe('');
  });
});
