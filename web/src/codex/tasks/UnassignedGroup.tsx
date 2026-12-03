import { useAssistantData, useAssistantStore } from '../data';
import type { AssistantStore } from '../data/store';
import { atTime } from '../data/tasks/engine';
import { rowKey, type ItemRow } from '../data/sync';
import { live } from '../data/wiki/wiki';
import { openMeeting, showSnack } from '../view';
import { Fold } from '../Fold';
import { Row } from '../../ui/Row';
import { Button } from '../../ui/Button';
import { dayLabel } from './days';
import { taskTitle } from './taskMeta';
import { unassignedGroups, type UnassignedGroup } from '../../../../shared/unassigned';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

type Store = Pick<AssistantStore, 'update' | 'snapshot'>;
const still = (store: Store, r: ItemRow, status: string) => store.snapshot().items.find((x) => x.profile === r.profile && x.id === r.id)?.status === status;

function change(store: Store, r: ItemRow, status: string, text: string) {
  void store.update(r, { status });
  showSnack(text, () => { if (still(store, r, status)) void store.update(r, { status: 'unassigned' }); });
}

// Dismisses every row of one meeting with one snack and one Undo.
export function notMineAll(store: Store, rows: ItemRow[]) {
  for (const r of rows) void store.update(r, { status: 'dismissed' });
  showSnack(rows.length === 1 ? 'Moved to Not mine' : `Moved ${rows.length} to Not mine`, () => rows.forEach((r) => { if (still(store, r, 'dismissed')) void store.update(r, { status: 'unassigned' }); }));
}

function UnassignedRow({ row, store, now }: { row: ItemRow; store: Store; now: number }) {
  const at = atTime(row.at);
  return (
    <Row plain className="mt-act unassigned" title={taskTitle(row)} meta={at != null ? dayLabel(at, now) : undefined}
      trailing={<>
        <Button variant="tinted" size="sm" onClick={() => change(store, row, 'open', 'Added to Today')}>Take it</Button>
        <Button variant="plain" size="sm" onClick={() => change(store, row, 'dismissed', 'Moved to Not mine')}>Not mine</Button>
      </>} />
  );
}

// Meeting actions nobody took, folded, one sub-header per meeting, newest first.
export function UnassignedSection({ rows, now = Date.now() }: { rows: ItemRow[]; now?: number }) {
  const snap = useAssistantData();
  const store = useAssistantStore();
  if (!rows.length) return null;
  const meetings = live(snap.meetings);
  const byKey = new Map(rows.map((r) => [rowKey(r), r]));
  const groups = unassignedGroups(
    rows.map((r) => ({ key: rowKey(r), meeting: r.meeting_id ? `${r.profile}:${r.meeting_id}` : null, status: r.status })),
    meetings.map((m) => ({ key: rowKey(m), title: m.title, starts_at: m.starts_at })),
    now,
  );
  const group = (g: UnassignedGroup) => {
    const rs = g.keys.map((k) => byKey.get(k)!);
    const m = g.meeting ? meetings.find((x) => rowKey(x) === g.meeting) : undefined;
    return (
      <div key={g.meeting ?? 'none'} className="ov-unassigned">
        <div className="ov-unassigned-head">
          {m ? <button className="ov-unassigned-title" onClick={() => openMeeting(m)}>{g.title || 'Meeting'}</button> : <span className="ov-unassigned-title">No meeting</span>}
          {g.at != null && <span className="ov-unassigned-day">{dayLabel(g.at, now)}</span>}
          <Button variant="plain" size="sm" onClick={() => notMineAll(store, rs)}>Not mine for all</Button>
        </div>
        {rs.map((r) => <UnassignedRow key={rowKey(r)} row={r} store={store} now={now} />)}
      </div>
    );
  };
  const old = groups.filter((g) => g.old);
  const oldRows = old.flatMap((g) => g.keys.map((k) => byKey.get(k)!));
  return (
    <Fold id="tasks-unassigned" title="Unassigned" count={rows.length}>
      <div className="mt-tasks" id="tasks-unassigned">
        {groups.filter((g) => !g.old).map(group)}
        {old.length > 0 && (
          <div className="ov-unassigned-old">
            <Fold id="tasks-unassigned-old" remember={false} count={oldRows.length}
              title={<>Older than a week<span className="ov-unassigned-meta">{plural(oldRows.length, 'action')} from {plural(old.length, 'meeting')}</span></>}
              action={<Button variant="plain" size="sm" onClick={() => notMineAll(store, oldRows)}>Not mine for all</Button>}>
              {old.map(group)}
            </Fold>
          </div>
        )}
      </div>
    </Fold>
  );
}
