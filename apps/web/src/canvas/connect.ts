import { canConnect, type Capabilities, type Check } from '@spark-flow/core';
import { currentFlow } from './store';

export type Candidate = { source: string; target: string; targetHandle?: string | null };

// Whether a dragged edge may land, judged by core against the flow as it stands.
export function checkConnection({ source, target, targetHandle }: Candidate, caps: Capabilities | undefined): Check {
  const flow = currentFlow();
  if (flow === null) return { ok: false, reason: 'No flow is open' };
  if (caps === undefined) return { ok: false, reason: 'Waiting for Studio' };
  const edge = { id: 'candidate', from: { node: source }, to: { node: target, port: targetHandle ?? '' } };
  return canConnect(flow, edge, caps);
}
