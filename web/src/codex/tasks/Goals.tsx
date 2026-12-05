import { useEffect, useRef, useState } from 'react';
import { useAssistantTable, useAssistantStore } from '../data';
import { GOAL, MAX_GOALS, goalsOf } from '../data/tasks/goals';
import { weekStart } from '../data/dates';
import type { ItemRow, Profile } from '../data/sync';
import { attempt, openWeekGoals, useView } from '../view';
import { Button, Chip, chipClass, IconButton, Section, Select, TextField, toast } from '../../ui';
import { goalTitle } from '../../../../shared/util';

function GoalInput({ row }: { row: ItemRow }) {
  const store = useAssistantStore();
  const [text, setText] = useState(row.title ?? '');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (document.activeElement !== input.current) setText(row.title ?? ''); }, [row.title]);
  const save = () => {
    const t = text.trim();
    if (t && t !== row.title) void store.update(row, { title: t.slice(0, 120) });
  };
  return (
    <div className="gl-row" role="listitem">
      <TextField bare ref={input} className="gl-input" value={text} aria-label="Goal" onChange={(e) => setText(e.target.value)} onBlur={() => { if (text.trim()) save(); else setText(row.title ?? ''); }}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); else if (e.key === 'Escape') setText(row.title ?? ''); }} />
      <IconButton icon="close" label={`Remove ${goalTitle(row)}`} title="Remove goal" size="sm" small onClick={() => { void store.update(row, { deleted: 1 }); toast('Goal deleted', { undo: () => void store.update(row, { deleted: 0 }) }); }} />
    </div>
  );
}

// The add state of this week's goals: the target profile (the pick under All), its goals and the add action.
export function useAddGoal(now: number) {
  const store = useAssistantStore();
  const items = useAssistantTable('items');
  const { filter } = useView();
  const [pick, setPick] = useState<Profile>('work');
  const profile = filter === 'all' ? pick : filter;
  const goals = goalsOf(items, now, profile);
  const [text, setText] = useState('');
  const adding = useRef(false);
  const add = async () => {
    const t = text.trim();
    if (!t || adding.current || goals.length >= MAX_GOALS) return;
    adding.current = true;
    setText('');
    if (!(await attempt(() => store.capture(t, GOAL, profile, weekStart(now)), 'Goal not saved'))) setText(t);
    adding.current = false;
  };
  return { goals, profile, pick: filter === 'all' ? setPick : undefined, text, setText, add };
}

// The Work and Personal choice (under All only) and the field that adds a goal; hidden once the week is full.
export function GoalField({ goals, profile, pick, text, setText, add }: ReturnType<typeof useAddGoal>) {
  if (goals.length >= MAX_GOALS) return null;
  return (
    <>
      {pick && (
        <div className="gl-row">
          <Chip tone="work" on={profile === 'work'} onClick={() => pick('work')}>Work</Chip>
          <Chip tone="personal" on={profile === 'personal'} onClick={() => pick('personal')}>Personal</Chip>
        </div>
      )}
      <TextField bare className="gl-input" value={text} placeholder="Add a goal for this week" aria-label="New goal" enterKeyHint="done" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void add(); else if (e.key === 'Escape') setText(''); }} />
    </>
  );
}

// Up to three goals for the current week, on the Week view.
export function WeekGoals({ now }: { now: number }) {
  const add = useAddGoal(now);
  return (
    <section className="mt-wk-sec">
      <Section label="Goals this week" count={add.goals.length} action={<Button size="sm" variant="plain" onClick={openWeekGoals}>All goals</Button>} />
      {add.goals.length > 0 && <div role="list" aria-label="Goals">{add.goals.map((g) => <GoalInput key={g.profile + g.id} row={g} />)}</div>}
      <GoalField {...add} />
    </section>
  );
}

// Links a task to one of this week's goals of its profile.
export function GoalPick({ row, onPick }: { row: ItemRow; onPick: (goal: string | null) => void }) {
  const items = useAssistantTable('items');
  const goals = goalsOf(items, Date.now(), row.profile);
  const linked = row.goal ? items.find((r) => r.profile === row.profile && r.id === row.goal && !r.deleted) : undefined;
  if (!goals.length && !linked) return null;
  const options = linked && !goals.includes(linked) ? [linked, ...goals] : goals;
  return (
    <Select bare className={chipClass({ quiet: !linked })} value={linked?.id ?? ''} aria-label="Goal" onChange={(e) => onPick(e.target.value || null)}>
      <option value="">No goal</option>
      {options.map((g) => <option key={g.id} value={g.id}>{goalTitle(g)}</option>)}
    </Select>
  );
}
