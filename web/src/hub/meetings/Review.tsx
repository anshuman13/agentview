import { Fragment, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAssistantTable, useAssistantStore } from '../data';
import { Badge, IconButton, EmptyState, ListRow, Menu, MenuItem, SectionHeader, toast } from '../../ui';
import { nextMonday, nudgeText, unanswered, waitingByPerson, weeklyReview } from '../tasks/data/review';
import type { ItemRow } from '../data/sync';
import type { Patch } from '../data/store';
import { PickTime, when } from '../tasks/week/time';
import { taskTitle } from '../tasks/taskMeta';
import { copyText, useView } from '../view';
import { safeHref } from '../../ui/util';

function More({ children }: { children: (close: () => void) => ReactNode }) {
  const [menu, setMenu] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <span className="as-wrap-more">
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
          {children(() => setMenu(false))}
        </Menu>
      )}
    </span>
  );
}

function Group({ title, rows, children }: { title: string; rows: ItemRow[]; children: (r: ItemRow) => ReactNode }) {
  if (!rows.length) return null;
  return (
    <section className="mt-wk-sec">
      <SectionHeader label={title} count={rows.length} />
      <div className="as-group">
        {rows.map((r) => (
          <Fragment key={r.profile + r.id}>{children(r)}</Fragment>
        ))}
      </div>
    </section>
  );
}

export function Review({ now }: { now: number }) {
  const store = useAssistantStore();
  const all = useAssistantTable('items');
  const briefs = useAssistantTable('briefs');
  const { filter } = useView();
  const items = useMemo(() => (filter === 'all' ? all : all.filter((i) => i.profile === filter)), [all, filter]);
  const r = useMemo(() => weeklyReview(items, now), [items, now]);
  const mail = useMemo(
    () => unanswered(briefs.filter((b) => filter === 'all' || b.profile === filter)),
    [briefs, filter],
  );
  const waiting = useMemo(() => waitingByPerson(items, now, mail), [items, now, mail]);
  const change = (row: ItemRow, patch: Patch, text: string) => {
    const before = Object.fromEntries(Object.keys(patch).map((k) => [k, row[k as keyof ItemRow]])) as Patch;
    void store.update(row, patch);
    toast(text, { undo: () => void store.update(row, before) });
  };
  const reschedule = (row: ItemRow, t: number) =>
    change(row, { at: t, rolls: null, rolled_from: null }, `Due ${when(t)}`);
  const actions = (row: ItemRow) => (
    <ListRow
      size="nav"
      label={taskTitle(row)}
      description={(row.rolls ?? 0) > 0 ? `Moved ${row.rolls}x` : undefined}
      trailing={
        <>
          <PickTime
            className={'bt bt-secondary bt-sm'}
            title="Reschedule"
            label="Reschedule"
            onPick={(t) => reschedule(row, t)}
          />
          <More>
            {(close) => (
              <>
                <MenuItem
                  icon="calendar"
                  title="Next Monday 09:00"
                  onClick={() => {
                    close();
                    reschedule(row, nextMonday(now));
                  }}
                >
                  Next Monday
                </MenuItem>
                <MenuItem
                  danger
                  icon="trash"
                  onClick={() => {
                    close();
                    change(row, { deleted: 1 }, 'Dropped');
                  }}
                >
                  Drop
                </MenuItem>
              </>
            )}
          </More>
        </>
      }
    />
  );
  const empty = !r.done.length && !r.slipped.length && !r.stuck.length && !waiting.length;
  return (
    <>
      <div className="mt-log-bar">
        <span className="mt-load-share">
          Weekly review: {r.done.length} done, {r.slipped.length} slipped, {r.stuck.length} stuck
        </span>
      </div>
      <Group title="Done this week" rows={r.done}>
        {(row) => <ListRow size="nav" label={taskTitle(row)} />}
      </Group>
      <Group title="Slipped" rows={r.slipped}>
        {actions}
      </Group>
      <Group title="Stuck" rows={r.stuck}>
        {actions}
      </Group>
      {waiting.length > 0 && (
        <section className="mt-wk-sec">
          <SectionHeader label="Waiting on" count={waiting.length} />
          <div className="as-group">
            {waiting.map((g) => {
              const links = g.rows.filter((x) => x.url);
              return (
                <ListRow
                  size="nav"
                  key={g.name}
                  label={g.name}
                  description={g.rows.map((x) => `${x.title} (${x.days}d)`).join(', ')}
                  trailing={g.rows[0].late ? <Badge status="late" reason="Over 3 working days" /> : undefined}
                  onClick={() => copyText(nudgeText(g), 'Nudge copied')}
                  actions={
                    links.length > 0 ? (
                      <More>
                        {(close) =>
                          links.map((x) => (
                            <MenuItem key={x.key} icon="link-external" href={safeHref(x.url!)} onClick={close}>
                              Open {x.title}
                            </MenuItem>
                          ))
                        }
                      </More>
                    ) : undefined
                  }
                  tabIndex={0}
                />
              );
            })}
          </div>
        </section>
      )}
      {empty && <EmptyState look="line" size="sm" icon="calendar" area="meetings" title="Nothing to review" />}
    </>
  );
}
