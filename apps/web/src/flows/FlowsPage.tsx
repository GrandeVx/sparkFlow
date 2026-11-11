import { useState } from 'react';
import type { FlowSummary } from '../api/flows';
import { PageTitle } from '../shell/Shell';
import { Confirm } from '../ui/Confirm';
import { FlowCard, NewFlowTile } from './FlowCard';
import { useFlowActions, useFlowList, useStartFlow } from './useFlows';

const message = (error: Error | null) => error && <p className="mb-6 text-[13px] text-danger">{error.message}</p>;

export function FlowsPage() {
  const flows = useFlowList();
  const start = useStartFlow();
  const { rename, duplicate, remove } = useFlowActions();
  const [deleting, setDeleting] = useState<FlowSummary | null>(null);
  // When the list was read: the times are as of then, and move on with each read.
  const now = flows.dataUpdatedAt;

  const confirmDelete = (flow: FlowSummary) =>
    remove.mutate(flow.id, { onSettled: () => setDeleting(null) });

  return (
    <>
      <PageTitle>Flows</PageTitle>
      {message(flows.error ?? start.error ?? rename.error ?? duplicate.error ?? remove.error)}
      <div className="grid grid-cols-2 gap-x-5 gap-y-8">
        {flows.data?.map((flow) => (
          <FlowCard
            key={flow.id}
            flow={flow}
            now={now}
            actions={{
              onRename: (name) => rename.mutate({ id: flow.id, name }),
              onDuplicate: () => duplicate.mutate(flow.id),
              onDelete: () => setDeleting(flow),
            }}
          />
        ))}
        {flows.isSuccess && (
          <NewFlowTile onClick={() => start.mutate(null)} disabled={start.isPending}>
            {start.isPending ? 'Creating…' : 'New Flow'}
          </NewFlowTile>
        )}
      </div>
      {flows.isPending && <p className="text-sm text-fg-subtle">Loading your flows…</p>}
      {flows.data?.length === 0 && (
        <p className="mt-6 text-sm text-fg-subtle">No flows yet. Start an empty one, or pick a starting node on Home.</p>
      )}
      {deleting && (
        <Confirm
          title={`Delete ${deleting.name}?`}
          detail={`${deleting.running ? 'A run is in progress in this flow: deleting it cancels the run. ' : ''}The flow and its generation history go; the files stay in Studio. It cannot be undone.`}
          action={remove.isPending ? 'Deleting…' : 'Delete'}
          danger
          busy={remove.isPending}
          onConfirm={() => confirmDelete(deleting)}
          onCancel={() => setDeleting(null)}
        />
      )}
    </>
  );
}
