import { Confirm } from '../ui/Confirm';
import { cancelDeletion, confirmDeletion, useDeletion } from './deletion';

// Asks before deleting nodes whose runs go with them.
export function ConfirmDelete() {
  const pending = useDeletion((state) => state.pending);
  if (pending === null) return null;
  return (
    <Confirm
      title={pending.title}
      detail={pending.detail}
      action="Delete"
      danger
      onConfirm={confirmDeletion}
      onCancel={cancelDeletion}
    />
  );
}
