import { canConnect, inputPort, type Capabilities, type Check } from '@spark-flow/core';
import { handleType } from './catalog';
import { currentFlow, useCanvas } from './store';

export type Candidate = { source: string; sourceHandle?: string | null; target: string; targetHandle?: string | null };

// Whether a dragged edge may land, judged by core against the flow as it stands; until Studio answers, without
// the limits of multi ports. Dragged from a given output handle, the port must take that handle's type (a Character
// node's pictures leave from one handle, its voice from another).
export function checkConnection({ source, sourceHandle, target, targetHandle }: Candidate, caps: Capabilities | undefined): Check {
  const flow = currentFlow();
  if (flow === null) return { ok: false, reason: 'No flow is open' };
  const edge = { id: 'candidate', from: { node: source }, to: { node: target, port: targetHandle ?? '' } };
  const checked = canConnect(flow, edge, caps);
  const { nodes } = useCanvas.getState();
  const from = nodes.find((node) => node.id === source);
  const to = nodes.find((node) => node.id === target)?.type;
  if (!checked.ok || !sourceHandle || from === undefined || to === undefined) return checked;
  const given = handleType(from, { id: sourceHandle, type: 'source' });
  const taken = inputPort(to, targetHandle ?? '')?.type;
  return given === taken ? checked : { ok: false, reason: `This output gives ${given ?? 'nothing yet'}, ${targetHandle ?? 'the port'} takes ${taken ?? 'nothing'}` };
}
