import { ROW_STATE_LABEL, type RowState } from '../../../shared/chat/sessionRow';
import { Icon } from './Icon';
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

// The state icon on a Sessions row, chats and builds alike, one glyph each: an amber arc while working, an amber
// question mark when it needs a yes, a green dot for done and unread, a red dot for failed; idle has none. The word is
// the tooltip and the accessible name.
export function StateIcon({ state }: { state: RowState | null }) {
  if (!state) return <span className="si si-idle" />;
  const label = ROW_STATE_LABEL[state];
  return (
    <Tooltip text={label}>
      <span className={`si si-${state}`} role="img" aria-label={label}>
        {state === 'needs' && <Icon name="question" small />}
      </span>
    </Tooltip>
  );
}

// The count of chats working or waiting as a pill with the working arc: on a collapsed project or a Mac.
export function StateCount({ n, label }: { n: number; label: string }) {
  if (!n) return null;
  return (
    <span className="si-count" role="img" aria-label={label}>
      <span className="si si-running" />
      {n}
    </span>
  );
}
