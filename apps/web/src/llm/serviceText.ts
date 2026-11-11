import type { LlmService } from '@spark-flow/core';

// "3:07", or "1:02:07" past an hour, since `since`; never below zero (the Spark's clock and ours may differ a little).
export function elapsed(since: string, now: number): string {
  const total = Math.max(0, Math.floor((now - Date.parse(since)) / 1000));
  const [h, m, s] = [Math.floor(total / 3600), Math.floor((total % 3600) / 60), total % 60];
  const two = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

// The service in a sentence, and what can be done with it now. A loading one is not stopped: the server refuses it
// while systemd still starts the unit.
export function serviceLine(label: string, { state, since, error }: LlmService, now: number) {
  switch (state) {
    case 'starting':
      return { text: `Starting ${label} · ${elapsed(since, now)}`, action: null };
    case 'running':
      return { text: `${label} is running`, action: 'stop' as const };
    case 'stopping':
      return { text: `Stopping ${label}…`, action: null };
    case 'failed':
      return { text: error ?? `${label} failed`, action: 'start' as const };
    case 'stopped':
      return { text: `${label} is not running`, action: 'start' as const };
  }
}

// The badge of the Models page.
export function serviceBadge({ state, since }: LlmService, now: number): string {
  const words = { stopped: 'Not running', starting: 'Starting', running: 'Running', stopping: 'Stopping', failed: 'Failed' };
  return state === 'starting' ? `${words.starting} · ${elapsed(since, now)}` : words[state];
}
