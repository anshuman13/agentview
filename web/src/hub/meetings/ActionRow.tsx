import { useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useAssistantStore } from '../data';
import { atTime } from '../tasks/data/engine';
import type { AssistantStore, Patch } from '../data/store';
import { draftFor, linearIssue } from './data/meetingMarkdown';
import { actionBadge, assignChoices, displayName, peopleOf, reviewKey } from './data/meetings';
import { firstName } from './data/points';
import type { ItemRow } from '../data/sync';
import type { Meeting } from '../wiki/data/wiki';
import { PickTime, when } from '../tasks/week/time';
import { taskTitle } from '../tasks/taskMeta';
import { snoozeText, snoozes } from '../AskBar';
import { Icon } from '../../ui/Icon';
import {
  ApprovalCard,
  Badge,
  cssVars,
  Button,
  IconButton,
  ListRow,
  Menu,
  MenuItem,
  MenuSeparator,
  toast,
} from '../../ui';
import { copyText, openTask } from '../view';
import { actionMenu } from '../../../../shared/chat/actionMenu';
import { safeHref } from '../../ui/util';
import { UNROLL, useActions } from '../useActions';
import { reopenPatch, restoreToast } from '../../../../shared/build/autoDone';
import { DROPPED, hasTag } from '../../../../shared/tasks/unassigned';

import { STALE_ROLLS } from '../../../../shared/tasks/rules';

const before = (row: ItemRow, patch: Patch) =>
  Object.fromEntries(Object.keys(patch).map((k) => [k, row[k as keyof ItemRow]])) as Patch;

// Accepting a stale row clears its rolls.
const acceptPatch = (row: ItemRow): Patch => ({ status: 'open', ...((row.rolls ?? 0) >= STALE_ROLLS && UNROLL) });

export function confirmAll(store: AssistantStore, rows: ItemRow[]) {
  const undo = rows.map((r) => [r, before(r, acceptPatch(r))] as const);
  for (const r of rows) void store.update(r, acceptPatch(r));
  const open = (r: ItemRow) =>
    store.snapshot().items.find((i) => i.profile === r.profile && i.id === r.id)?.status === 'open';
  toast(`${rows.length} added to Today`, {
    undo: () =>
      undo.forEach(([r, prev]) => {
        if (open(r)) void store.update(r, prev);
      }),
  });
}

export function dismissAll(store: AssistantStore, rows: ItemRow[]) {
  for (const r of rows) void store.update(r, { status: 'dismissed' });
  toast(`${rows.length} dismissed`, { undo: () => rows.forEach((r) => void store.update(r, { status: r.status })) });
}

const Pop = ({ anchor, children }: { anchor: RefObject<HTMLElement | null>; children: ReactNode }) => {
  const r = anchor.current!.getBoundingClientRect();
  const up = r.bottom + 320 > window.innerHeight && r.top > window.innerHeight - r.bottom;
  return createPortal(
    <div
      className={up ? 'mt-pop up' : 'mt-pop'}
      style={cssVars({ '--top': `${up ? r.top : r.bottom}px`, '--right': `${window.innerWidth - r.right}px` })}
    >
      {children}
    </div>,
    document.body,
  );
};

type Close = (f: () => void) => () => void;

// Keys on a focused suggested action: j/k move between them, y accepts and n dismisses, then focus moves to the next.
function reviewKeys(accept: () => void, dismiss: () => void) {
  const suggestedRows = () => [...document.querySelectorAll<HTMLElement>('.mt-act.suggested')];
  return (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
    const el = e.currentTarget;
    const intent = reviewKey(e.key);
    if (!intent) return;
    e.preventDefault();
    e.stopPropagation();
    const rows = suggestedRows();
    const i = rows.indexOf(el);
    if (intent === 'next' || intent === 'prev') return rows[i + (intent === 'next' ? 1 : -1)]?.focus();
    if (intent === 'accept') accept();
    else dismiss();
    let tries = 0;
    const move = () => {
      if (el.isConnected) {
        if (++tries < 20) requestAnimationFrame(move);
        return;
      }
      const left = suggestedRows();
      (left[i] ?? left[i - 1])?.focus();
    };
    requestAnimationFrame(move);
  };
}

type MenuKind = 'more' | 'assign' | 'snooze';

// The kebab's popover: the More menu, or the Assign or Snooze menu it leads to.
function ActionMenus({
  row,
  meeting,
  menu,
  setMenu,
  kebab,
  dismiss,
  pickWho,
  extraItems,
}: {
  row: ItemRow;
  meeting?: Meeting;
  menu: MenuKind;
  setMenu: (m: MenuKind | null) => void;
  kebab: RefObject<HTMLButtonElement | null>;
  dismiss: () => void;
  pickWho: (who: string | null) => void;
  extraItems?: (close: Close) => ReactNode;
}) {
  const act = useActions();
  const status = row.status ?? '';
  const at = atTime(row.at);
  const cur = row.assignee || null;
  const close: Close = (f) => () => {
    setMenu(null);
    f();
  };
  const items = actionMenu(status);
  const mark = (on: boolean) => on && <Icon name="check" small />;
  return (
    <Pop anchor={kebab}>
      {menu === 'more' && (
        <Menu trigger={kebab} onClose={() => setMenu(null)}>
          {extraItems?.(close)}
          {items.notMine && (
            <MenuItem icon="circle-slash" onClick={close(dismiss)}>
              Not mine
            </MenuItem>
          )}
          {meeting && items.assign && (
            <MenuItem icon="person" onClick={() => setMenu('assign')}>
              Assign
            </MenuItem>
          )}
          {items.snooze && (
            <MenuItem icon="clock" onClick={() => setMenu('snooze')}>
              Snooze
            </MenuItem>
          )}
          <MenuItem icon="edit" onClick={close(() => openTask(row))}>
            Edit
          </MenuItem>
          {meeting && status === 'open' && (
            <MenuItem icon="issues" href={linearIssue(row, meeting)} onClick={() => setMenu(null)}>
              New Linear issue
            </MenuItem>
          )}
          {meeting && (
            <MenuItem icon="copy" onClick={close(() => copyText(draftFor(row, meeting), 'Message copied'))}>
              Copy as message
            </MenuItem>
          )}
          {!meeting && row.source_url && (
            <MenuItem icon="link-external" href={safeHref(row.source_url)} onClick={() => setMenu(null)}>
              Open source
            </MenuItem>
          )}
          {!meeting && row.draft && (
            <MenuItem icon="copy" onClick={close(() => copyText(row.draft!, 'Draft copied'))}>
              Copy draft
            </MenuItem>
          )}
          <MenuSeparator />
          <MenuItem danger icon="trash" onClick={close(() => act.remove(row))}>
            Delete
          </MenuItem>
        </Menu>
      )}
      {menu === 'assign' && (
        <Menu trigger={kebab} onClose={() => setMenu(null)}>
          <MenuItem aria-checked={!cur} onClick={() => pickWho(null)}>
            {mark(!cur)}Me
          </MenuItem>
          {assignChoices(cur, meeting ? peopleOf(meeting) : []).map((n) => (
            <MenuItem key={n} aria-checked={n === cur} onClick={() => pickWho(n)}>
              {mark(n === cur)}
              {displayName(n)}
            </MenuItem>
          ))}
        </Menu>
      )}
      {menu === 'snooze' && (
        <Menu trigger={kebab} onClose={() => setMenu(null)}>
          {snoozes().map((s) => (
            <MenuItem key={s.label} onClick={close(() => act.snooze(row, s.at(new Date(), row.profile)))}>
              {snoozeText(s, new Date(), row.profile)}
            </MenuItem>
          ))}
          <PickTime
            className="ui-menu-item"
            label="Pick date"
            value={at}
            onPick={(t) => close(() => act.snooze(row, t))()}
          />
        </Menu>
      )}
    </Pop>
  );
}

// An action from a meeting: a title, a meta line, one button for its status and a kebab with the rest. Suggested ones
// are kept (Today) or dismissed (Not mine, by swipe or n); unassigned ones can be taken; dismissed ones restored.
export function ActionRow({
  row,
  meeting,
  meta: metaText,
  noBadge,
  extraItems,
}: {
  row: ItemRow;
  meeting?: Meeting;
  meta?: string;
  noBadge?: boolean;
  extraItems?: (close: Close) => ReactNode;
}) {
  const store = useAssistantStore();
  const [menu, setMenu] = useState<MenuKind | null>(null);
  const kebab = useRef<HTMLButtonElement>(null);
  const change = (patch: Patch, text: string) => {
    const prev = before(row, patch);
    void store.update(row, patch);
    toast(text, { undo: () => void store.update(row, prev) });
  };
  const status = row.status ?? '';
  const done = status === 'done';
  const at = atTime(row.at);
  const accept = () => change(acceptPatch(row), 'Added to Today');
  const dismiss = () => change({ status: 'dismissed' }, meeting ? 'Moved to Not mine' : 'Dismissed');
  const check = () => {
    change(done ? reopenPatch(row.tags) : { status: 'done' }, done ? 'Moved back to Today' : 'Done');
  };
  const cur = row.assignee || null;
  const pickWho = (who: string | null) => {
    setMenu(null);
    if (who === cur) return;
    change({ assignee: who }, who ? `Assigned to ${firstName(displayName(who))}` : 'Assigned to me');
  };
  const badge = actionBadge(row);
  const meta =
    metaText ??
    (status === 'dismissed' && hasTag(row.tags, DROPPED) ? 'Dropped after 14 days' : null) ??
    [
      (status === 'open' || status === 'suggested') && at != null && when(at),
      cur && firstName(displayName(cur)),
      row.text,
    ]
      .filter(Boolean)
      .join(' · ');
  const primary = {
    open: ['Done', check],
    done: ['Not done', check],
    suggested: ['Mine', accept],
    unassigned: ['Take it', () => change({ status: 'open' }, 'Added to Today')],
    dismissed: [
      'Restore',
      () => {
        const p = reopenPatch(row.tags, 'suggested');
        change(p, restoreToast(p.status));
      },
    ],
  }[status] as [string, () => void] | undefined;
  const el = (
    <ListRow
      size="nav"
      className={`mt-act ${status}`}
      {...(status === 'suggested' && { tabIndex: 0, onKeyDown: reviewKeys(accept, dismiss) })}
      label={taskTitle(row)}
      description={meta}
      trailing={
        <>
          {badge && !noBadge && <Badge {...badge} />}
          {primary && (
            <Button small onClick={primary[1]}>
              {primary[0]}
            </Button>
          )}
          <IconButton
            ref={kebab}
            icon="kebab-horizontal"
            label="More"
            aria-haspopup="menu"
            aria-expanded={menu != null}
            onClick={() => setMenu(menu === 'more' ? null : 'more')}
          />
          {menu && (
            <ActionMenus
              row={row}
              meeting={meeting}
              menu={menu}
              setMenu={setMenu}
              kebab={kebab}
              dismiss={dismiss}
              pickWho={pickWho}
              extraItems={extraItems}
            />
          )}
        </>
      }
    />
  );
  return el;
}

// A suggested meeting action as an approval: the task exactly as it will be added, Not now moves it to Not mine,
// Create adds it to Today, the pencil changes its title first.
export function ActionApproval({ row, meeting }: { row: ItemRow; meeting: Meeting }) {
  const store = useAssistantStore();
  const change = (patch: Patch, text: string) => {
    const prev = before(row, patch);
    void store.update(row, patch);
    toast(text, { undo: () => void store.update(row, prev) });
  };
  const at = atTime(row.at);
  const owner = row.assignee ? displayName(row.assignee) : 'Me';
  return (
    <ApprovalCard
      title={`Task from ${meeting.title ?? 'the meeting'}`}
      facts={[{ label: 'Owner', value: owner }, ...(at != null ? [{ label: 'Due', value: when(at) }] : [])]}
      text={taskTitle(row)}
      act="Create"
      onEdit={(t) => t && void store.update(row, { title: t })}
      onAct={(t) => change({ ...acceptPatch(row), ...(t && t !== taskTitle(row) && { title: t }) }, 'Added to Today')}
      onNotNow={() => change({ status: 'dismissed' }, 'Moved to Not mine')}
    />
  );
}
