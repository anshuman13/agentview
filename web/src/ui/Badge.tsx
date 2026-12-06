import { ROW_STATE_LABEL, type RowState } from '../../../shared/chat/sessionRow';
import { Tooltip } from './overlays/Tooltip';

export type BadgeSpec = {
  status: 'waiting' | 'sent' | 'skipped' | 'failed' | 'done' | 'late' | 'new' | 'running';
  label?:
    | 'Overdue'
    | 'Needs you'
    | 'To review'
    | 'Needs review'
    | 'Held'
    | 'Near cap'
    | 'Live'
    | 'Connected'
    | 'Conflicts'
    | 'In wiki'
    | 'Stale';
  reason?: string;
};

// The status each label may replace the word on.
export const LABEL_ON: Record<NonNullable<BadgeSpec['label']>, BadgeSpec['status']> = {
  Overdue: 'late',
  'Needs you': 'waiting',
  'To review': 'waiting',
  'Needs review': 'waiting',
  Held: 'waiting',
  'Near cap': 'waiting',
  Live: 'running',
  Connected: 'done',
  Conflicts: 'waiting',
  'In wiki': 'skipped',
  Stale: 'skipped',
};

export function Badge({ status, label, reason, count }: BadgeSpec & { count?: number }) {
  const word = label && LABEL_ON[label] === status ? label : status[0].toUpperCase() + status.slice(1);
  return (
    <span className={`badge ${status}`} aria-label={reason} title={reason}>
      {count != null ? `${count} ${word.toLowerCase()}` : word}
    </span>
  );
}

const STATE_DOT: Record<RowState, string> = { needs: 'warn', failed: 'bad', running: 'running', done: 'ok' };

// The state icon on a Sessions row, chats and builds alike: a dot with its word as tooltip and accessible name.
export function StateIcon({ state }: { state: RowState | null }) {
  if (!state) return <span className="dot idle" />;
  const label = ROW_STATE_LABEL[state];
  return (
    <Tooltip text={label}>
      <span className={`dot ${STATE_DOT[state]}`} role="img" aria-label={label} />
    </Tooltip>
  );
}
