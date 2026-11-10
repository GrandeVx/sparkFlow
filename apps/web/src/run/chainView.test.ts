import type { Chain } from '@spark-flow/core';
import { describe, expect, it } from 'vitest';
import { chainView } from './chainView';

const names: Record<string, string> = { t: 'Text', i: 'Image', v: 'Video' };
const name = (id: string) => names[id] ?? id;
const chain = (status: Chain['status'], steps: Chain['steps']): Chain => ({
  id: 'c1',
  from: 't',
  status,
  startedAt: '2026-11-10T10:00:00.000Z',
  steps,
});

describe('chainView', () => {
  it('shows each step while it runs, and the one running now', () => {
    const view = chainView(chain('running', [{ node: 't', state: 'passed' }, { node: 'i', state: 'running' }, { node: 'v', state: 'waiting' }]), name);
    expect(view).toMatchObject({ running: true, done: 1, total: 3, current: 'i', outcome: 'Running 2 of 3' });
    expect(view.steps['v']).toEqual({ state: 'waiting' });
  });

  it('says why the steps after a failure were skipped', () => {
    const view = chainView(
      chain('failed', [{ node: 't', state: 'passed' }, { node: 'i', state: 'failed', error: 'out of memory' }, { node: 'v', state: 'skipped' }]),
      name,
    );
    expect(view.steps['i']).toEqual({ state: 'failed', why: 'out of memory' });
    expect(view.steps['v']).toEqual({ state: 'skipped', why: 'Skipped: Image failed' });
    expect(view).toMatchObject({ running: false, current: undefined, outcome: 'Image failed, so 1 node did not run' });
  });

  it('tells a cancel from a finish', () => {
    expect(chainView(chain('cancelled', [{ node: 'i', state: 'cancelled' }, { node: 'v', state: 'skipped' }]), name).outcome).toBe(
      'Image was cancelled, so 1 node did not run',
    );
    expect(chainView(chain('cancelled', [{ node: 'i', state: 'done' }, { node: 'v', state: 'skipped' }]), name).steps['v']?.why).toBe(
      'Skipped: The run was cancelled',
    );
    expect(chainView(chain('done', [{ node: 't', state: 'passed' }, { node: 'i', state: 'done' }]), name).outcome).toBe('Finished: 2 nodes ran');
  });
});
