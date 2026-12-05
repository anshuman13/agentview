import { DlButton } from '../../ui';
import type { BulkKind } from '../useActions';

export function BulkBar({ count, enabled, bulk, cancel }: { count: number; enabled: boolean; bulk: (kind: BulkKind) => void; cancel: () => void }) {
  return (
    <div className="as-bulk" role="toolbar" aria-label="Selected tasks">
      <span className="as-bulk-n">{count} selected</span>
      <DlButton small disabled={!enabled} onClick={() => bulk('done')}>Done</DlButton>
      <DlButton small disabled={!enabled} onClick={() => bulk('tomorrow')}>Move to tomorrow</DlButton>
      <DlButton small disabled={!enabled} onClick={() => bulk('snooze')}>Snooze</DlButton>
      <DlButton variant="danger" small disabled={!enabled} onClick={() => bulk('delete')}>Delete</DlButton>
      <DlButton variant="ghost" small onClick={cancel}>Cancel</DlButton>
    </div>
  );
}
