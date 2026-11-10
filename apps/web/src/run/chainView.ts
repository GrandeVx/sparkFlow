import type { Chain, ChainStep } from '@spark-flow/core';

export type StepView = { state: ChainStep['state']; why?: string };

export type ChainView = {
  id: string;
  status: Chain['status'];
  running: boolean;
  // The node it started from, and how far it got.
  from: string;
  done: number;
  total: number;
  // The step running now, while it runs.
  current: string | undefined;
  steps: Record<string, StepView>;
  // After it ended, in a line: what happened.
  outcome: string;
};

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

// What a "Run from here" looks like on the canvas: each node's step, why the skipped ones were skipped, and a line
// saying how it went. `name` gives a node's name.
export function chainView(chain: Chain, name: (node: string) => string): ChainView {
  const stopper = chain.steps.find((step) => step.state === 'failed' || step.state === 'cancelled');
  const stopped = stopper && (stopper.state === 'failed' ? `${name(stopper.node)} failed` : `${name(stopper.node)} was cancelled`);
  const why = chain.status === 'cancelled' && stopper === undefined ? 'The run was cancelled' : stopped;
  const steps = Object.fromEntries(
    chain.steps.map((step): [string, StepView] => {
      if (step.state === 'skipped') return [step.node, { state: 'skipped', ...(why ? { why: `Skipped: ${why}` } : {}) }];
      if (step.error) return [step.node, { state: step.state, why: step.error }];
      return [step.node, { state: step.state }];
    }),
  );
  const done = chain.steps.filter((step) => step.state === 'done' || step.state === 'passed').length;
  const skipped = chain.steps.filter((step) => step.state === 'skipped').length;
  const outcome =
    chain.status === 'running'
      ? `Running ${done + 1} of ${chain.steps.length}`
      : chain.status === 'done'
        ? `Finished: ${plural(done, 'node')} ran`
        : `${why ?? 'Stopped'}${skipped > 0 ? `, so ${plural(skipped, 'node')} did not run` : ''}`;
  return {
    id: chain.id,
    status: chain.status,
    running: chain.status === 'running',
    from: chain.from,
    done,
    total: chain.steps.length,
    current: chain.steps.find((step) => step.state === 'running' || step.state === 'waiting')?.node,
    steps,
    outcome,
  };
}
