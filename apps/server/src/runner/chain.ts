import { chainOrder, type Chain, type ChainStep, type Flow, type FlowNode } from '@spark-flow/core';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { FlowStore } from '../flows/store';
import { inFlight, nodeIn, now, withNode } from './results';
import type { RunnerResult } from './runner';

type ChainOptions = {
  store: FlowStore;
  // A run of one node on behalf of chain `chainId`, which its claim lets through.
  start(flowId: string, nodeId: string, chainId: string): Promise<RunnerResult>;
  cancelNode(flowId: string, nodeId: string): Promise<RunnerResult>;
  once(key: string, task: () => Promise<void>): void;
  pollMs: number;
  signal: AbortSignal | undefined;
};

export type Chains = {
  runFrom(flowId: string, nodeId: string): Promise<RunnerResult>;
  cancel(flowId: string, chain: Chain): Promise<RunnerResult>;
  // Follows a running chain to its end; once per chain.
  drive(flowId: string, chainId: string): void;
  // After a restart: cancels what a cancelled chain left running (a step that was still being submitted).
  settle(flow: Flow): void;
};

// The flow's running chain, when `nodeId` is one of its steps.
export const activeChain = (flow: Flow | null, nodeId: string): Chain | undefined =>
  flow?.chain?.status === 'running' && flow.chain.steps.some((step) => step.node === nodeId) ? flow.chain : undefined;

// Text and Upload nodes only give what they hold.
const runs = (node: FlowNode) => node.type !== 'text' && node.type !== 'upload';
// Whether the node's job (or LLM request) was started at `at` or later.
const startedSince = (node: FlowNode, at: string) => (node.submitting?.at ?? node.pendingJob?.submittedAt ?? '') >= at;
const errorOf = (result: RunnerResult) => ('error' in result.body ? result.body.error : `Answered ${result.status}`);

// "Run from here": runs a node and then each node downstream, one at a time, each after its upstream nodes, through
// the single-run path. The plan and each step's state are written to the flow, so a restart resumes the chain where
// it was. The first failure or cancel ends it; the steps that did not run are marked skipped.
export function createChains({ store, start, cancelNode, once, pollMs, signal }: ChainOptions): Chains {
  // Steps started by this process: one that leaves no result failed. One started before a restart may never have
  // reached Studio, and runs again.
  const started = new Set<string>();

  const update = (flowId: string, chainId: string, change: (chain: Chain, flow: Flow) => Flow) =>
    store.update(flowId, (flow) =>
      flow.chain?.id === chainId && flow.chain.status === 'running' ? change(flow.chain, flow) : flow,
    );

  const setStep = (flowId: string, chainId: string, index: number, step: Partial<ChainStep>) =>
    update(flowId, chainId, (chain, flow) => ({
      ...flow,
      chain: { ...chain, steps: chain.steps.map((one, i) => (i === index ? { ...one, ...step } : one)) },
    }));

  // Ends the chain: `mark` gives each step that has not run yet its last state.
  const finish = (flowId: string, chainId: string, status: Chain['status'], mark: (step: ChainStep, i: number) => ChainStep) =>
    update(flowId, chainId, (chain, flow) => ({
      ...flow,
      chain: {
        ...chain,
        status,
        endedAt: now(),
        steps: chain.steps.map((step, i) => (step.state === 'waiting' || step.state === 'running' ? mark(step, i) : step)),
      },
    }));

  // Ends the chain at step `index`, which gets `state`; the steps after it are skipped.
  const fail = (flowId: string, chainId: string, index: number, state: 'failed' | 'cancelled', error?: string) =>
    finish(flowId, chainId, state, (step, i) =>
      i === index ? { ...step, state, ...(error === undefined ? {} : { error }) } : { ...step, state: 'skipped' },
    );

  // Cancels the node's run once it has a job to cancel; a run still being submitted gets one soon.
  async function cancelSoon(flowId: string, nodeId: string): Promise<void> {
    while (signal?.aborted !== true) {
      const node = nodeIn(await store.get(flowId), nodeId);
      if (node === undefined || !inFlight(node)) return;
      if (node.pendingJob !== undefined) {
        const result = await cancelNode(flowId, nodeId);
        if (result.status !== 202) console.error(`[chain] cancelling ${nodeId}: ${errorOf(result)}`);
        return;
      }
      await sleep(pollMs);
    }
  }

  // One step forward; false when the chain is over (or not ours to follow).
  async function step(flowId: string, chainId: string): Promise<boolean> {
    const flow = await store.get(flowId);
    const chain = flow?.chain;
    if (flow === null || chain?.id !== chainId || chain.status !== 'running') return false;
    const index = chain.steps.findIndex((one) => one.state === 'waiting' || one.state === 'running');
    const current = chain.steps[index];
    if (current === undefined) {
      await finish(flowId, chainId, 'done', (one) => one);
      return false;
    }
    const node = nodeIn(flow, current.node);
    if (node === undefined) {
      // The rest still runs; a node that needed this one's output reports what it lacks when its turn comes.
      await setStep(flowId, chainId, index, { state: 'skipped', error: 'The node was deleted' });
      return true;
    }
    if (!runs(node)) {
      await setStep(flowId, chainId, index, { state: 'passed' });
      return true;
    }
    const key = `${chainId}/${index}`;
    if (current.state === 'waiting') {
      const at = now();
      const marked = await setStep(flowId, chainId, index, { state: 'running', at });
      if (marked?.chain?.steps[index]?.at !== at) return true;
      started.add(key);
      const result = await start(flowId, node.id, chainId);
      const after = await store.get(flowId);
      if (after?.chain?.id !== chainId || after.chain.status !== 'running') {
        // Cancelled while it was being started.
        await cancelSoon(flowId, node.id);
        return false;
      }
      const left = nodeIn(after, node.id);
      if (result.status !== 202 && !(left !== undefined && inFlight(left) && startedSince(left, at))) {
        await fail(flowId, chainId, index, 'failed', errorOf(result));
        return false;
      }
      return true;
    }
    if (inFlight(node)) {
      await sleep(pollMs);
      return true;
    }
    const made = node.generations.find((one) => one.createdAt >= (current.at ?? chain.startedAt));
    if (made === undefined) {
      if (started.has(key)) {
        await fail(flowId, chainId, index, 'failed', `${node.name || node.type} left no result`);
        return false;
      }
      await setStep(flowId, chainId, index, { state: 'waiting' });
      return true;
    }
    if (made.status === 'ok') {
      // Its new take is its output, for the steps after it; a failed step keeps the take the user chose.
      await update(flowId, chainId, (one, stored) => ({
        ...withNode(stored, node.id, (it) => ({ ...it, selected: made.id })),
        chain: { ...one, steps: one.steps.map((it, i) => (i === index ? { ...it, state: 'done' } : it)) },
      }));
      return true;
    }
    await fail(flowId, chainId, index, made.status === 'cancelled' ? 'cancelled' : 'failed', made.error);
    return false;
  }

  function drive(flowId: string, chainId: string): void {
    once(`chain:${chainId}`, async () => {
      while (signal?.aborted !== true) {
        const more = await step(flowId, chainId).catch((error: unknown) => {
          console.error(`[chain] chain ${chainId} of flow ${flowId} failed a step, retrying:`, error);
          return sleep(pollMs).then(() => true);
        });
        if (!more) return;
      }
    });
  }

  return {
    drive,

    settle(flow) {
      const chain = flow.chain;
      if (chain?.status !== 'cancelled') return;
      for (const node of flow.nodes) {
        if ((node.submitting?.chain ?? node.pendingJob?.chain) !== chain.id) continue;
        void cancelSoon(flow.id, node.id).catch((error: unknown) =>
          console.error(`[chain] cancelling ${node.id} of cancelled chain ${chain.id} failed:`, error),
        );
      }
    },

    async runFrom(flowId, nodeId) {
      const flow = await store.get(flowId);
      if (flow === null || nodeIn(flow, nodeId) === undefined) return { status: 404, body: { error: 'No such flow or node' } };
      // Refused while another chain runs, or a node of this one is already running.
      const refusal = (current: Flow) => {
        if (current.chain?.status === 'running') return 'A "Run from here" is already running in this flow';
        const plan = chainOrder(current, nodeId);
        if (!plan.ok) return plan.error;
        const busy = plan.order
          .map((id) => nodeIn(current, id))
          .find((one) => one !== undefined && inFlight(one));
        return busy === undefined ? null : `${busy.name || busy.type} is already running`;
      };
      const plan = chainOrder(flow, nodeId);
      if (!plan.ok) return { status: 400, body: { error: plan.error } };
      const refused = refusal(flow);
      if (refused !== null) return { status: 409, body: { error: refused } };
      const order = plan.order;
      const chain: Chain = {
        id: randomUUID(),
        from: nodeId,
        status: 'running',
        startedAt: now(),
        steps: order.map((node) => ({ node, state: 'waiting' })),
      };
      const claimed = await store.update(flowId, (current) => (refusal(current) === null ? { ...current, chain } : current));
      if (claimed?.chain?.id !== chain.id) return { status: 409, body: { error: 'The flow changed meanwhile; try again' } };
      drive(flowId, chain.id);
      return { status: 202, body: { chain: chain.id, nodes: order } };
    },

    async cancel(flowId, chain) {
      const running = chain.steps.find((one) => one.state === 'running');
      await finish(flowId, chain.id, 'cancelled', (one) => ({ ...one, state: one.state === 'running' ? 'cancelled' : 'skipped' }));
      // A node still being submitted can take a while to have a job; the answer does not wait for it.
      if (running !== undefined) {
        void cancelSoon(flowId, running.node).catch((error: unknown) =>
          console.error(`[chain] cancelling ${running.node} failed:`, error),
        );
      }
      return { status: 202, body: { chain: chain.id, nodes: chain.steps.map((one) => one.node) } };
    },
  };
}
