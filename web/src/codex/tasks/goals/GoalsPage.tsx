import { useMemo, useRef, useState } from 'react';
import { useAssistantStore, useAssistantTable, useSyncGate } from '../../data';
import {
  GOAL,
  MAX_GOALS,
  goalHistory,
  goalSummary,
  goalsOf,
  moveBlock,
  reopenBlock,
  titleKey,
} from '../../data/tasks/goals';
import { weekStart } from '../../data/dates';
import { atTime } from '../../data/tasks/engine';
import type { ItemRow } from '../../data/sync';
import { attempt, openTask, useView } from '../../view';
import { useScrolledHeader } from '../../scrolledHeader';
import { CodexHead } from '../../CodexHead';
import { GoalField, useAddGoal } from './Goals';
import { useMinute } from '../split';
import { dueText } from '../taskMeta';
import { taskTitle } from '../taskMeta';
import {
  Button,
  IconButton,
  EmptyState,
  ListRow,
  Menu,
  MenuItem,
  MenuSeparator,
  SectionHeader,
  Skeleton,
  TextField,
  toast,
} from '../../../ui';
import { AddSheet } from '../AddSheet';
import { goalTitle } from '../../../../../shared/util';

const BLOCK_TEXT = { full: `This week is full (${MAX_GOALS} goals)`, same: 'Already this week' };
const MOVE_TEXT = { full: `Next week is full (${MAX_GOALS} goals)`, same: 'Already a goal next week with this title' };

type Actions = {
  reopen: (g: ItemRow) => void;
  move: (g: ItemRow) => void;
  rename: (g: ItemRow, title: string) => Promise<void>;
  remove: (g: ItemRow) => void;
  addTask: (g: ItemRow) => void;
};

function GoalGroup({
  goal,
  items,
  showProfile,
  now,
  reopen,
  move,
  rename,
  remove,
  addTask,
}: { goal: ItemRow; items: ItemRow[]; showProfile: boolean; now: number } & Actions) {
  const [menu, setMenu] = useState(false);
  const [editing, setEditing] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const cancelled = useRef(false);
  const { tasks, count } = goalSummary(items, goal);
  const start = weekStart(atTime(goal.at) ?? now);
  const thisWeek = weekStart(now);
  const past = start < thisWeek;
  const block = past ? reopenBlock(items, goal, now) : start === thisWeek ? moveBlock(items, goal, now) : null;
  const finish = (save: boolean) => {
    if (cancelled.current) return;
    cancelled.current = true;
    setEditing(false);
    const title = input.current?.value.trim().slice(0, 120) ?? '';
    if (save && title && title !== goal.title) void rename(goal, title);
  };
  const edit = (
    <TextField
      bare
      ref={input}
      className="gl-input"
      defaultValue={goal.title ?? ''}
      maxLength={120}
      aria-label="Goal"
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish(true);
        else if (e.key === 'Escape') {
          e.stopPropagation();
          finish(false);
        }
      }}
    />
  );
  const label = editing ? (
    edit
  ) : (
    <>
      {goalTitle(goal)}
      {showProfile && ` · ${goal.profile === 'work' ? 'Work' : 'Personal'}`}
    </>
  );
  const action = (
    <>
      <IconButton
        ref={btn}
        icon="kebab-horizontal"
        label="More"
        aria-haspopup="menu"
        aria-expanded={menu}
        onClick={() => setMenu(!menu)}
      />
      {menu && (
        <Menu trigger={btn} onClose={() => setMenu(false)}>
          {!past && (
            <MenuItem
              icon="add"
              onClick={() => {
                setMenu(false);
                addTask(goal);
              }}
            >
              Add task
            </MenuItem>
          )}
          <MenuItem
            icon="edit"
            onClick={() => {
              setMenu(false);
              cancelled.current = false;
              setEditing(true);
            }}
          >
            Rename
          </MenuItem>
          {start === thisWeek && (
            <MenuItem
              icon="arrow-right"
              disabled={!!block}
              onClick={() => {
                setMenu(false);
                move(goal);
              }}
            >
              {block ? MOVE_TEXT[block] : 'Move to next week'}
            </MenuItem>
          )}
          {past && goal.title?.trim() && (
            <MenuItem
              icon="discard"
              disabled={!!block}
              onClick={() => {
                setMenu(false);
                reopen(goal);
              }}
            >
              {block ? BLOCK_TEXT[block] : 'Reopen this week'}
            </MenuItem>
          )}
          <MenuSeparator />
          <MenuItem
            danger
            icon="trash"
            onClick={() => {
              setMenu(false);
              remove(goal);
            }}
          >
            Delete
          </MenuItem>
        </Menu>
      )}
    </>
  );
  return (
    <div className="gl-group">
      <SectionHeader label={label} count={count} meta={action} />
      {tasks.length ? (
        tasks.map((t) => (
          <ListRow
            size="nav"
            key={t.id}
            label={taskTitle(t)}
            description={t.status === 'done' ? 'Done' : dueText(t, now)}
            onClick={() => openTask(t)}
            tabIndex={0}
          />
        ))
      ) : (
        <EmptyState
          look="line"
          size="sm"
          icon="target"
          title="No tasks yet"
          hint="Tasks linked to this goal show here"
          action={
            !past && (
              <Button small icon="add" onClick={() => addTask(goal)}>
                Add task
              </Button>
            )
          }
        />
      )}
    </div>
  );
}

export function GoalsPage({ onMenu }: { onMenu: () => void }) {
  const store = useAssistantStore();
  const items = useAssistantTable('items');
  const gate = useSyncGate();
  const { filter } = useView();
  const now = useMinute();
  const weeks = useMemo(() => goalHistory(items, now, filter === 'all' ? undefined : filter), [items, now, filter]);
  const busy = useRef(false);
  const scroller = useRef<HTMLDivElement>(null);
  useScrolledHeader(scroller, true);
  const [adding, setAdding] = useState<string | null>(null);
  const add = useAddGoal(now);
  const reopen = async (g: ItemRow) => {
    const title = (g.title ?? '').trim().slice(0, 120);
    if (!title || busy.current) return;
    busy.current = true;
    if (await attempt(() => store.capture(title, GOAL, g.profile, weekStart(now)), 'Goal not reopened'))
      toast('Goal reopened');
    busy.current = false;
  };
  const move = async (g: ItemRow) => {
    if (busy.current) return;
    busy.current = true;
    const d = new Date(weekStart(now));
    const at = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7).getTime();
    if (await attempt(() => store.update(g, { at }), 'Goal not moved'))
      toast('Moved to next week', { undo: () => void store.update(g, { at: g.at as number }) });
    busy.current = false;
  };
  const rename = async (g: ItemRow, title: string) => {
    if (
      goalsOf(items, atTime(g.at) ?? now, g.profile).some((r) => r.id !== g.id && titleKey(r.title) === titleKey(title))
    )
      return toast('Already a goal that week');
    await attempt(() => store.update(g, { title }), 'Goal not renamed');
  };
  const remove = (g: ItemRow) => {
    void store.update(g, { deleted: 1 });
    toast('Goal deleted', { undo: () => void store.update(g, { deleted: 0 }) });
  };
  return (
    <div className="wk narrow">
      <CodexHead title="Goals" onMenu={onMenu} />
      <div className="wk-scroll" ref={scroller}>
        <div className="mt-page">
          {gate.loading && !items.length ? (
            <Skeleton />
          ) : (
            <>
              {add.goals.length < MAX_GOALS && (
                <div className="mt-wk-sec">
                  <GoalField {...add} />
                </div>
              )}
              {!weeks.length ? (
                <EmptyState
                  look="line"
                  size="sm"
                  icon="target"
                  title="No goals yet"
                  hint={`Set up to ${MAX_GOALS} goals for this week in the field above`}
                />
              ) : (
                weeks.map((w) => (
                  <section key={w.start}>
                    <SectionHeader label={w.label} />
                    <div className="ui-group">
                      {w.goals.map((g) => (
                        <GoalGroup
                          key={g.profile + g.id}
                          goal={g}
                          items={items}
                          showProfile={filter === 'all'}
                          now={now}
                          reopen={reopen}
                          move={move}
                          rename={rename}
                          remove={remove}
                          addTask={(g) => setAdding(g.id)}
                        />
                      ))}
                    </div>
                  </section>
                ))
              )}
            </>
          )}
        </div>
      </div>
      {adding && <AddSheet filter={filter} goal={adding} onClose={() => setAdding(null)} />}
    </div>
  );
}
