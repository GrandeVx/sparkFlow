import type { VideoEngineView } from '@spark-flow/core';
import { describe, expect, it } from 'vitest';
import { enginesUp } from './engineUp';

const since = '2026-11-11T10:00:00.000Z';
const engine = (state: VideoEngineView['service']['state']): VideoEngineView => ({ id: 'ltx', label: 'LTX-2.5', reachable: false, service: { state, since } });

describe('engines that hold memory', () => {
  it('lists an engine that is starting, loaded or stopping, and none that is stopped or failed', () => {
    expect(enginesUp([engine('stopped'), engine('failed')])).toEqual([]);
    expect(enginesUp(undefined)).toEqual([]);
    expect(enginesUp([engine('starting')]).map(({ text, busy }) => [text, busy])).toEqual([['LTX-2.5 starting', true]]);
    expect(enginesUp([engine('running')]).map(({ text, busy }) => [text, busy])).toEqual([['LTX-2.5 loaded', false]]);
    expect(enginesUp([engine('stopping')])[0]?.busy).toBe(true);
  });
});
