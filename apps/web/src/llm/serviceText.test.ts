import { describe, expect, it } from 'vitest';
import { elapsed, serviceBadge, serviceLine } from './serviceText';

const since = '2026-11-11T10:00:00.000Z';
const at = (seconds: number) => Date.parse(since) + seconds * 1000;

describe('LLM service words', () => {
  it('counts the time since a state began', () => {
    expect(elapsed(since, at(0))).toBe('0:00');
    expect(elapsed(since, at(187))).toBe('3:07');
    expect(elapsed(since, at(3727))).toBe('1:02:07');
    expect(elapsed(since, at(-5))).toBe('0:00');
  });

  it('offers Start when stopped or failed, Stop when starting or running, nothing while stopping', () => {
    expect(serviceLine('Qwen', { state: 'stopped', since }, at(1))).toEqual({ text: 'Qwen is not running', action: 'start' });
    expect(serviceLine('Qwen', { state: 'failed', since, error: 'Qwen did not answer within 35 min' }, at(1))).toEqual({
      text: 'Qwen did not answer within 35 min',
      action: 'start',
    });
    expect(serviceLine('Qwen', { state: 'starting', since }, at(65))).toEqual({ text: 'Starting Qwen · 1:05', action: 'stop' });
    expect(serviceLine('Qwen', { state: 'running', since }, at(1))).toEqual({ text: 'Qwen is running', action: 'stop' });
    expect(serviceLine('Qwen', { state: 'stopping', since }, at(1))).toEqual({ text: 'Stopping Qwen…', action: null });
    expect(serviceBadge({ state: 'starting', since }, at(65))).toBe('Starting · 1:05');
    expect(serviceBadge({ state: 'stopped', since }, at(65))).toBe('Not running');
  });
});
