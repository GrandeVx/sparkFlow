import { useCanvas } from '../canvas/store';
import { chainView, type ChainView } from './chainView';
import { useRuns } from './runs';

const nameOf = (id: string) => useCanvas.getState().nodes.find((node) => node.id === id)?.data.name ?? 'A removed node';

// The flow's "Run from here" as the canvas shows it: while it runs, and after it ended until the user closes it.
export function useChain(): ChainView | null {
  const chain = useCanvas((state) => state.meta?.chain);
  const dismissed = useRuns((state) => state.dismissedChain);
  if (chain === undefined || (chain.status !== 'running' && chain.id === dismissed)) return null;
  return chainView(chain, nameOf);
}

export const dismissChain = (id: string) => useRuns.setState({ dismissedChain: id });
