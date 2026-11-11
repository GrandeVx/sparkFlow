import type { NodeType } from '@spark-flow/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'wouter';
import { changeFlow, createFlow, deleteFlow, duplicateFlow, listFlows, saveFlow } from '../api/flows';
import { savesSettled } from '../flow/autosave';
import { nodeCatalog } from '../canvas/catalog';
import { newId } from '../ui/ids';

// Read after the saves of flows just left (for at most a few seconds, as one may be retrying), so the list shows
// their last names.
const SETTLE = 4000;
export const useFlowList = () =>
  useQuery({
    queryKey: ['flows'],
    queryFn: async () => {
      await Promise.race([savesSettled(), new Promise((resolve) => setTimeout(resolve, SETTLE))]);
      return listFlows();
    },
    refetchOnMount: 'always',
  });

// Creates a flow, with one node of `type` in the middle of the screen when given, and opens it unless the user
// went elsewhere meanwhile. A flow whose first node could not be added is deleted again.
export function useStartFlow() {
  const [, navigate] = useLocation();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (type: NodeType | null) => {
      const from = window.location.pathname;
      const flow = await createFlow();
      if (type === null) return { flow, from };
      const { width, label } = nodeCatalog[type];
      const node = { id: newId(), type, name: label, position: { x: 0, y: 0 }, prompt: '', params: {}, generations: [] };
      const viewport = { x: Math.round(window.innerWidth / 2 - width / 2), y: Math.round(window.innerHeight / 2 - 220), zoom: 1 };
      try {
        const seeded = await saveFlow({ ...flow, viewport, nodes: [node] });
        if (seeded.kind !== 'saved') throw new Error(seeded.kind === 'refused' ? seeded.error : 'The new flow changed meanwhile');
        return { flow: seeded.flow, from };
      } catch (error) {
        await deleteFlow(flow.id).catch((cause: unknown) => console.error('[flows] removing the unseeded flow failed:', cause));
        throw error;
      }
    },
    onSuccess: ({ flow, from }) => {
      void client.invalidateQueries({ queryKey: ['flows'] });
      if (window.location.pathname === from) navigate(`/flows/${flow.id}`);
    },
  });
}

// Rename, duplicate and delete, each refreshing the list when done.
export function useFlowActions() {
  const client = useQueryClient();
  const onSettled = () => client.invalidateQueries({ queryKey: ['flows'] });
  return {
    rename: useMutation({
      mutationFn: ({ id, name }: { id: string; name: string }) => changeFlow(id, (flow) => ({ ...flow, name })),
      onSettled,
    }),
    duplicate: useMutation({ mutationFn: duplicateFlow, onSettled }),
    remove: useMutation({ mutationFn: deleteFlow, onSettled }),
  };
}
