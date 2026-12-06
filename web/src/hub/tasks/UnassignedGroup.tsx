import { useAssistantData, useAssistantStore } from '../data';
import type { AssistantStore } from '../data/store';
import { atTime, statusTime } from '../data/tasks/engine';
import { rowKey, type ItemRow } from '../data/sync';
import { live } from '../data/wiki/wiki';
import { openMeeting } from '../view';
import { useFold } from '../sections';
import { Button, ListRow, Pressable, SectionHeader, toast } from '../../ui';
import { dayLabel } from './week/days';
import { taskTitle } from './taskMeta';
import { unassignedGroups, type UnassignedGroup } from '../../../../shared/tasks/unassigned';
import { reopenPatch } from '../../../../shared/build/autoDone';
import { useActions } from '../useActions';
import { meetingTitle } from '../../../../shared/util';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

type Store = Pick<AssistantStore, 'update' | 'snapshot'>;
const still = (store: Store, r: ItemRow, status: string) =>
  store.snapshot().items.find((x) => x.profile === r.profile && x.id === r.id)?.status === status;

function change(store: Store, r: ItemRow, status: string, text: string) {
  void store.update(r, { status });
  toast(text, {
    undo: () => {
      if (still(store, r, status)) void store.update(r, { status: 'unassigned' });
    },
  });
}

// Dismisses every row of one meeting with one snack and one Undo.
export function notMineAll(store: Store, rows: ItemRow[]) {
  for (const r of rows) void store.update(r, { status: 'dismissed' });
  toast(rows.length === 1 ? 'Moved to Not mine' : `Moved ${rows.length} to Not mine`, {
    undo: () =>
      rows.forEach((r) => {
        if (still(store, r, 'dismissed')) void store.update(r, { status: 'unassigned' });
      }),
  });
}

// Brings every dropped row back to Unassigned with one snack and one Undo.
export function restoreAll(store: Store, rows: ItemRow[]) {
  for (const r of rows) void store.update(r, reopenPatch(r.tags, 'suggested'));
  toast(rows.length === 1 ? 'Back to unassigned' : `${rows.length} back to unassigned`, {
    undo: () =>
      rows.forEach((r) => {
        if (still(store, r, 'unassigned')) void store.update(r, { status: r.status, tags: r.tags });
      }),
  });
}

function DroppedRow({
  row,
  meeting,
  now,
}: {
  row: ItemRow;
  meeting?: { title: string | null; starts_at: number | null };
  now: number;
}) {
  const { restore } = useActions();
  const meta = meeting
    ? `${meetingTitle(meeting)}${meeting.starts_at != null ? ` · ${dayLabel(meeting.starts_at, now)}` : ''}`
    : `No meeting · ${dayLabel(statusTime(row), now)}`;
  return (
    <ListRow
      size="nav"
      className="mt-act unassigned"
      label={taskTitle(row)}
      description={meta}
      trailing={
        <Button variant="ghost" small onClick={() => restore(row)}>
          Restore
        </Button>
      }
    />
  );
}

function UnassignedRow({ row, store, now }: { row: ItemRow; store: Store; now: number }) {
  const at = atTime(row.at);
  return (
    <ListRow
      size="nav"
      className="mt-act unassigned"
      label={taskTitle(row)}
      description={at != null ? dayLabel(at, now) : undefined}
      trailing={
        <>
          <Button small onClick={() => change(store, row, 'open', 'Added to Today')}>
            Take it
          </Button>
          <Button variant="ghost" small onClick={() => change(store, row, 'dismissed', 'Moved to Not mine')}>
            Not mine
          </Button>
        </>
      }
    />
  );
}

// Meeting actions nobody took, folded, one sub-header per meeting, newest first.
export function UnassignedSection({
  rows,
  dropped = [],
  now = Date.now(),
}: {
  rows: ItemRow[];
  dropped?: ItemRow[];
  now?: number;
}) {
  const snap = useAssistantData();
  const store = useAssistantStore();
  const fold = useFold('tasks-unassigned');
  const oldFold = useFold('tasks-unassigned-old', false);
  const droppedFold = useFold('tasks-unassigned-dropped', false);
  if (!rows.length && !dropped.length) return null;
  const meetings = live(snap.meetings);
  const byKey = new Map(rows.map((r) => [rowKey(r), r]));
  const groups = unassignedGroups(
    rows.map((r) => ({
      key: rowKey(r),
      meeting: r.meeting_id ? `${r.profile}:${r.meeting_id}` : null,
      status: r.status,
    })),
    meetings.map((m) => ({ key: rowKey(m), title: m.title, starts_at: m.starts_at })),
    now,
  );
  const group = (g: UnassignedGroup) => {
    const rs = g.keys.map((k) => byKey.get(k)!);
    const m = g.meeting ? meetings.find((x) => rowKey(x) === g.meeting) : undefined;
    return (
      <div key={g.meeting ?? 'none'} className="ov-unassigned">
        <div className="ov-unassigned-head">
          {m ? (
            <Pressable className="ov-unassigned-title" onClick={() => openMeeting(m)}>
              {meetingTitle(g)}
            </Pressable>
          ) : (
            <span className="ov-unassigned-title">No meeting</span>
          )}
          {g.at != null && <span className="ov-unassigned-day">{dayLabel(g.at, now)}</span>}
          <Button variant="ghost" small onClick={() => notMineAll(store, rs)}>
            Not mine for all
          </Button>
        </div>
        {rs.map((r) => (
          <UnassignedRow key={rowKey(r)} row={r} store={store} now={now} />
        ))}
      </div>
    );
  };
  const old = groups.filter((g) => g.old);
  const oldRows = old.flatMap((g) => g.keys.map((k) => byKey.get(k)!));
  return (
    <section>
      <SectionHeader label="Unassigned" count={rows.length || undefined} {...fold} />
      {fold.open && (
        <div className="ov-fold" id="tasks-unassigned">
          {groups.some((g) => !g.old) && <div className="mt-tasks">{groups.filter((g) => !g.old).map(group)}</div>}
          {old.length > 0 && (
            <section>
              <SectionHeader
                label="Older than a week"
                count={oldRows.length}
                meta={`${plural(oldRows.length, 'action')} from ${plural(old.length, 'meeting')}`}
                actions={
                  <Button variant="ghost" small onClick={() => notMineAll(store, oldRows)}>
                    Not mine for all
                  </Button>
                }
                {...oldFold}
              />
              {oldFold.open && (
                <div className="ov-fold">
                  <div className="mt-tasks">{old.map(group)}</div>
                </div>
              )}
            </section>
          )}
          {dropped.length > 0 && (
            <section>
              <SectionHeader
                label="Dropped after 14 days"
                count={dropped.length}
                meta={`${dropped.length} this week`}
                actions={
                  <Button variant="ghost" small onClick={() => restoreAll(store, dropped)}>
                    Restore all
                  </Button>
                }
                {...droppedFold}
              />
              {droppedFold.open && (
                <div className="ov-fold">
                  <div className="mt-tasks ov-unassigned">
                    {dropped.map((r) => (
                      <DroppedRow
                        key={rowKey(r)}
                        row={r}
                        now={now}
                        meeting={
                          r.meeting_id
                            ? meetings.find((m) => m.profile === r.profile && m.id === r.meeting_id)
                            : undefined
                        }
                      />
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </section>
  );
}
