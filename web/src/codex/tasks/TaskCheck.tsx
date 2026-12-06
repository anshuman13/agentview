import { useEffect, useState } from 'react';
import type { ItemRow } from '../data/sync';
import { Icon } from '../../ui/Icon';
import { useActions } from '../useActions';
import { Pressable, Tooltip } from '../../ui';

export function Check({ row, onDone }: { row: ItemRow; onDone?: () => void }) {
  const act = useActions();
  const [checked, setChecked] = useState(false);
  useEffect(() => setChecked(false), [row.status]);
  const isDone = row.status === 'done' || row.status === 'dismissed';
  if (row.status === 'note')
    return (
      <span className="as-check note">
        <Icon name="note" />
      </span>
    );
  const tick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (row.status === 'dismissed') return act.restore(row);
    if (isDone) return act.reopen(row);
    if (checked) return;
    setChecked(true);
    setTimeout(() => {
      act.done(row);
      onDone?.();
    }, 260);
  };
  const label = row.status === 'dismissed' ? 'Restore' : isDone ? 'Not done' : 'Done';
  return (
    <Tooltip text={label} describe={false}>
      <Pressable className={`as-check${checked || isDone ? ' on' : ''}`} aria-label={label} onClick={tick}>
        <Icon name={checked || isDone ? 'pass-filled' : 'circle-large-outline'} />
      </Pressable>
    </Tooltip>
  );
}
