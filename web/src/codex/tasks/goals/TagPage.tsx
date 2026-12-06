import { useMemo } from 'react';
import { useAssistant } from '../../data';
import { tagTasks } from '../../data/tasks/tagTasks';
import { rowKey } from '../../data/sync';
import { IconButton, EmptyState, Pressable, sectionCount, SectionHeader } from '../../../ui';
import { setView, useEscapeBack } from '../../view';
import { TaskRow } from '../Task';

export function TagPage({ tag }: { tag: string }) {
  const { snap } = useAssistant();
  const back = () => setView({ tag: null });
  useEscapeBack(back);
  const rows = useMemo(() => tagTasks(snap.items, tag), [snap.items, tag]);
  return (
    <div className="assistant tasks">
      <div className="tasks-head">
        <IconButton icon="arrow-left" label="Back" onClick={back} />
        <SectionHeader
          label={
            <Pressable className="as-crumb" onClick={back}>
              Tasks
            </Pressable>
          }
        />
      </div>
      <div className="as-scroll">
        <SectionHeader label={`#${tag}`} count={sectionCount(rows.length)} />
        {rows.length ? (
          <div className="ui-group">
            {rows.map((r) => (
              <TaskRow key={r.profile + r.id} row={r} onOpen={() => setView({ open: rowKey(r) })} />
            ))}
          </div>
        ) : (
          <EmptyState look="line" size="sm" icon="checklist" title={`No open tasks with #${tag}`} />
        )}
      </div>
    </div>
  );
}
