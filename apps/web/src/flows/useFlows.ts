import type { NodeType } from '@spark-flow/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'wouter';
import { changeFlow, createFlow, deleteFlow, duplicateFlow, listFlows, saveFlow } from '../api/flows';
import { nodeCatalog } from '../canvas/catalog';

export const useFlowList = () => useQuery({ queryKey: ['flows'], queryFn: listFlows, refetchOnMount: 'always' });

// Creates a flow, with one node of `type` in the middle of the screen when given, and opens it.
export function useStartFlow() {
  const [, navigate] = useLocation();
  return useMutation({
    mutationFn: async (type: NodeType | null) => {
      const flow = await createFlow();
      if (type === null) return flow;
      const { width, label } = nodeCatalog[type];
      const node = { id: crypto.randomUUID(), type, name: label, position: { x: 0, y: 0 }, prompt: '', params: {}, generations: [] };
      const viewport = { x: Math.round(window.innerWidth / 2 - width / 2), y: Math.round(window.innerHeight / 2 - 220), zoom: 1 };
      const seeded = await saveFlow({ ...flow, viewport, nodes: [node] });
      if (seeded.kind !== 'saved') throw new Error(seeded.kind === 'refused' ? seeded.error : 'The new flow changed meanwhile');
      return seeded.flow;
    },
    onSuccess: (flow) => navigate(`/flows/${flow.id}`),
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
