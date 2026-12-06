import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import type { ReplyHistory } from '../data/store';
import { clearHistory, loadHistory } from '../replyHistory';
import { useAssistantStore } from '../data';
import { errorText, reviewedSince } from '../data/tasks/engine';
import { isSaid, type ItemRow } from '../data/sync';
import { tagList } from '../tasks/AddSheet';
import { SectionHead } from '../sections';
import {
  Badge,
  Button,
  IconButton,
  FilterChip,
  Loading,
  Menu,
  MenuItem,
  MenuSeparator,
  TextField,
  toast,
} from '../../ui';
import { AskRow } from '../AskRow';
import { ago } from '../../ui/util';
import { ymd } from '../data/dates';
import { nextNine, SNOOZES } from '../data/tasks/when';
import { copyText, openTask } from '../view';
import { useActions } from '../useActions';
import { Icon } from '../../ui/Icon';
import { askParts } from '../tasks/editor/taskChecklist';
import { taskTitle } from '../tasks/taskMeta';
import { sentText } from '../../../../shared/workspace/overview';
import { replyTo } from '../../../../shared/util';

const mine = (r: ItemRow) => tagList(r.tags).includes('needs-you');
// The scan tags an answer that rests on a live wiki claim with high confidence as faq: safe to send without reading.
const isFaq = (r: ItemRow) => tagList(r.tags).includes('faq');

const drafted = (r: ItemRow) => !!r.draft?.trim();
// Invites, seats and limit bumps: I grant these in an admin console, so the queue offers them as one list.
const admin = (r: ItemRow) => tagList(r.tags).some((t) => t === 'access' || t === 'limit');
export const adminList = (rows: ItemRow[]) =>
  rows
    .filter(admin)
    .map((r) => `- ${replyTo(r)}: ${taskTitle(r)}${r.source_url ? ` ${r.source_url}` : ''}`)
    .join('\n');

// Matches STALE in assistant/src/jobs/rollover.ts: a task rolled this often went back to review, and stays in Tasks.
const ROLLED = 3;
// An ask is a Slack or Gmail row waiting for review; it lives in the reply queue only, so Up next, Today, Tasks and Needs you leave it out.
export const queued = (r: ItemRow) =>
  (r.source === 'slack' || r.source === 'gmail') &&
  r.status === 'suggested' &&
  !r.deleted &&
  !isSaid(r) &&
  (r.rolls ?? 0) < ROLLED;
// Asks with a draft first, the ones that need me first, then FAQ answers, then oldest first, so a day's asks clear from one screen.
// A snoozed ask is left out until its time passes; a missing snoozed_until counts as not snoozed.
export const replyQueue = (review: ItemRow[], now: number) =>
  review
    .filter((r) => queued(r) && !((r.snoozed_until ?? 0) > now))
    .sort(
      (a, b) =>
        Number(drafted(b)) - Number(drafted(a)) ||
        Number(mine(b)) - Number(mine(a)) ||
        Number(isFaq(b)) - Number(isFaq(a)) ||
        reviewedSince(a) - reviewedSince(b),
    );

// What an ask row shows: the status line, the primary button and the More menu entries ('Snooze' stands for the snooze options).
export const askStatus = (r: ItemRow) => (mine(r) ? 'Needs you' : drafted(r) ? 'Reply ready' : 'No draft');
const sendable = (r: ItemRow) => r.source === 'slack' && drafted(r);
export const askPrimary = (r: ItemRow) => (sendable(r) ? (mine(r) ? 'Approve' : 'Send') : 'Open');
export const askMenu = (r: ItemRow) =>
  [
    sendable(r) && 'Edit draft',
    sendable(r) && r.people?.trim() && 'History',
    r.source_url && askPrimary(r) !== 'Open' && 'Open thread',
    'Done',
    'Make task',
    'Snooze',
    'Ask Claude',
    'Skip',
  ].filter((x): x is string => !!x);

export const STALE_DAYS = 3;
// Asks that have waited more than 3 days, in queue order.
export const staleAsks = (rows: ItemRow[], now: number) =>
  rows.filter((r) => now - reviewedSince(r) > STALE_DAYS * 86400_000);

export function snoozeOptions(now: number, profile: ItemRow['profile']) {
  const d = new Date(now);
  const next = nextNine(d, profile);
  const day = new Date(next).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  return [
    { label: SNOOZES[0].label, at: SNOOZES[0].at(d) },
    ...(d.getHours() < 15
      ? [{ label: 'Later today, 16:00', at: new Date(d.getFullYear(), d.getMonth(), d.getDate(), 16).getTime() }]
      : []),
    { label: `Next workday, ${day} 09:00`, at: next },
  ];
}

// The last replies sent to a person, so a draft stays consistent with what I already said.
function HistoryLines({
  data,
  error,
  who,
  retry,
}: {
  data: ReplyHistory | null;
  error: string;
  who: string;
  retry: () => void;
}) {
  const items = data?.replies;
  return (
    <div className="ov-ask-history">
      {error ? (
        <span className="muted small">
          {error}{' '}
          <Button small onClick={retry}>
            Retry
          </Button>
        </span>
      ) : !items ? (
        <Loading text="Loading replies" />
      ) : !items.length ? (
        <span className="muted small">No replies sent to {who} yet</span>
      ) : (
        items.map((r, i) => (
          <span key={i} className="muted small">
            {ymd(r.at)} · {r.line}
          </span>
        ))
      )}
    </div>
  );
}

const askRows = () => [...document.querySelectorAll<HTMLElement>('[data-reply-row]')];

// Keys on a focused ask: j/k or arrows move, s sends the draft, x skips; Enter opens through the button's own click.
// Returns the pending send or skip so the caller can move focus once the ask leaves the queue.
export function askKey(
  e: React.KeyboardEvent<HTMLElement>,
  a: { has: boolean; busy: boolean; send: () => Promise<void>; skip: () => Promise<void> },
) {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const step = e.key === 'j' || e.key === 'ArrowDown' ? 1 : e.key === 'k' || e.key === 'ArrowUp' ? -1 : 0;
  if (step) {
    const rows = askRows();
    rows[rows.indexOf(e.currentTarget) + step]?.focus();
    e.preventDefault();
    return;
  }
  const run = e.key === 's' && a.has ? a.send : e.key === 'x' ? a.skip : null;
  if (!run) return;
  e.preventDefault();
  if (!a.busy) return run();
}

// When the ask leaves the queue after a send or skip, focus moves to its neighbour; a failed send keeps focus on the row.
function focusAfter(el: HTMLElement, done: Promise<void>) {
  const rows = askRows();
  const i = rows.indexOf(el);
  const own = el.dataset.replyRow;
  const next = (rows[i + 1] ?? rows[i - 1])?.dataset.replyRow;
  if (!next) return;
  void done.then(() => {
    let tries = 0;
    const move = () => {
      const now = askRows();
      if (!now.some((r) => r.dataset.replyRow === own)) now.find((r) => r.dataset.replyRow === next)?.focus();
      else if (++tries < 20) requestAnimationFrame(move);
    };
    requestAnimationFrame(move);
  });
}

function Ask({ row, onAsk }: { row: ItemRow; onAsk: (r: ItemRow) => void }) {
  const store = useAssistantStore();
  const act = useActions();
  const has = sendable(row);
  const primary = askPrimary(row);
  const status = askStatus(row);
  const { quote, steps } = askParts(row.text);
  const showStatus = status !== 'No draft' || !steps.length;
  const [menu, setMenu] = useState(false);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(row.draft ?? '');
  const [edited, setEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [history, setHistory] = useState(false);
  const [data, setData] = useState<ReplyHistory | null>(null);
  const [historyError, setHistoryError] = useState('');
  const more = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!editing) setText(row.draft ?? '');
  }, [row.draft, editing]);
  const keep = () => {
    setEditing(false);
    if (text.trim() !== (row.draft ?? '')) {
      act.edit(row, { draft: text.trim() || null });
      setEdited(true);
    }
  };
  const loadLines = () => {
    setHistoryError('');
    loadHistory(store, row.people!).then(setData, (err: Error) => setHistoryError(err.message));
  };
  const toggleHistory = () => {
    if (!history && !data) loadLines();
    setHistory(!history);
  };
  const choose = (fn: () => void) => () => {
    setMenu(false);
    fn();
  };
  // The text goes with the request, so an edit made a moment ago is what gets posted even before it has synced.
  const send = async () => {
    const changed = editing ? text.trim() !== (row.draft ?? '') : edited;
    if (editing) keep();
    setBusy(true);
    setError('');
    try {
      const r = await store.sendReply(row.id, changed, text.trim());
      if (r.status === 'sent' || r.status === 'dry') {
        clearHistory(row.people);
        if (history) loadLines();
      }
      toast(sentText(r.status));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  // Skip closes a Slack ask on the hub with no reply, so it leaves the queue and the corrections run sees the dropped draft; a Gmail ask is dismissed.
  const skip = async () => {
    setBusy(true);
    try {
      if (row.source === 'gmail') {
        await store.update(row, { status: 'dismissed' });
        toast('Dismissed', { undo: () => void store.update(row, { status: row.status }) });
      } else {
        await store.skipAsk(row.id);
        toast('Skipped, no reply sent');
      }
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const key = (e: React.KeyboardEvent<HTMLElement>) => {
    const done = askKey(e, { has, busy, send, skip });
    if (done) focusAfter(e.currentTarget, done);
  };
  const open = () => window.open(row.source_url!, '_blank', 'noreferrer');
  const entries: Record<string, ReactNode> = {
    'Edit draft': (
      <MenuItem icon="edit" onClick={choose(() => setEditing(true))}>
        Edit draft
      </MenuItem>
    ),
    History: (
      <MenuItem icon="history" onClick={choose(toggleHistory)}>
        History
      </MenuItem>
    ),
    'Open thread': (
      <MenuItem icon="link" href={row.source_url ?? undefined} onClick={() => setMenu(false)}>
        Open thread
      </MenuItem>
    ),
    Done: (
      <MenuItem icon="check" disabled={busy} onClick={choose(() => act.done(row))}>
        Done
      </MenuItem>
    ),
    'Make task': (
      <MenuItem icon="add" disabled={busy} onClick={choose(() => act.toTask(row))}>
        Make task
      </MenuItem>
    ),
    'Ask Claude': (
      <MenuItem icon="sparkle" onClick={choose(() => onAsk(row))}>
        Ask Claude
      </MenuItem>
    ),
    Skip: (
      <MenuItem icon="close" disabled={busy} onClick={choose(() => void skip())}>
        Skip
      </MenuItem>
    ),
  };
  return (
    <AskRow
      data-reply-row={row.profile + row.id}
      onClick={() => openTask(row)}
      onKeyDown={key}
      title={taskTitle(row)}
      meta={
        <>
          {replyTo(row)} · {ago(reviewedSince(row))}
          {row.snoozed_until != null && ' · Snoozed'}
          {isFaq(row) && ' · FAQ'}
        </>
      }
      actions={
        <>
          {!has && row.source_url && (
            <Button small icon="link" onClick={open}>
              Open
            </Button>
          )}
          <span className="ov-more">
            <IconButton
              ref={more}
              icon="kebab-horizontal"
              label="More"
              aria-haspopup="menu"
              aria-expanded={menu}
              onClick={() => setMenu(!menu)}
            />
            {menu && (
              <Menu trigger={more} onClose={() => setMenu(false)}>
                {askMenu(row).map((k) =>
                  k === 'Snooze' ? (
                    snoozeOptions(Date.now(), row.profile).map((o) => (
                      <MenuItem
                        key={o.label}
                        icon="clock"
                        disabled={busy}
                        onClick={choose(() => act.snoozeAsk(row, o.at))}
                      >
                        {o.label}
                      </MenuItem>
                    ))
                  ) : (
                    <Fragment key={k}>{entries[k]}</Fragment>
                  ),
                )}
              </Menu>
            )}
          </span>
        </>
      }
    >
      <div className="ov-ask-under">
        {quote && <span className="ov-ask-quote">{quote}</span>}
        {status === 'Needs you' ? (
          <Badge status="waiting" label="Needs you" />
        ) : (
          showStatus && <span className={status === 'Reply ready' ? 'ov-ask-ready' : undefined}>{status}</span>
        )}
        {steps.map((st, i) => (
          <span key={i} className={st.done ? 'ov-ask-step' : 'ov-ask-step ov-ask-wait'}>
            {st.done && <Icon name="check" small />}
            {st.label}
          </span>
        ))}
        {drafted(row) && (
          <div className="ov-mail">
            <span className="ov-mail-line">
              <b>To</b>
              {replyTo(row)}
            </span>
            <span className="ov-mail-line">
              <b>Re</b>
              {taskTitle(row)}
            </span>
            {has && editing ? (
              <TextField
                bare
                multiline
                className="ov-ask-edit"
                autoFocus
                rows={3}
                value={text}
                aria-label="Reply draft"
                onChange={(e) => setText(e.target.value)}
                onBlur={keep}
              />
            ) : (
              <span className="ov-ask-draft clamp">{row.draft}</span>
            )}
            {has && (
              <span className="ov-mail-foot" onClick={(e) => e.stopPropagation()}>
                <Button
                  small
                  disabled={busy}
                  onClick={() => {
                    act.snoozeAsk(row, snoozeOptions(Date.now(), row.profile)[0].at);
                  }}
                >
                  Not now
                </Button>
                <Button
                  small
                  variant="primary"
                  icon={busy ? 'loading' : error ? 'refresh' : primary === 'Approve' ? 'check' : 'send'}
                  disabled={busy}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void send()}
                >
                  {error ? 'Retry' : primary}
                </Button>
              </span>
            )}
          </div>
        )}
        {history && row.people?.trim() && (
          <HistoryLines data={data} error={historyError} who={replyTo(row)} retry={loadLines} />
        )}
        {error && <span className="ov-ask-err">Not sent: {error}</span>}
      </div>
    </AskRow>
  );
}

export function ReplyQueue({
  rows,
  filtered = false,
  onClear,
  onAsk,
}: {
  rows: ItemRow[];
  filtered?: boolean;
  onClear?: () => void;
  onAsk: (r: ItemRow) => void;
}) {
  const store = useAssistantStore();
  const [sending, setSending] = useState(false);
  const [dismissing, setDismissing] = useState(false);
  const [menu, setMenu] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const faq = rows.filter(isFaq);
  const admins = rows.filter(admin).length;
  if (!rows.length) return null;
  // Posts every FAQ answer as it reads, one after the other, and reports how many went out.
  const sendAll = async () => {
    setSending(true);
    let sent = 0;
    for (const r of faq) {
      try {
        const res = await store.sendReply(r.id, false, (r.draft ?? '').trim());
        if (res.status === 'sent' || res.status === 'dry') {
          sent++;
          clearHistory(r.people);
        }
      } catch {
        break;
      }
    }
    setSending(false);
    if (sent) toast(sent === faq.length ? `Sent ${sent} FAQ answers` : `Sent ${sent} of ${faq.length} FAQ answers`);
  };
  // Dismissing keeps the drafts and sends nothing; one Undo restores each row that went through unless its status changed since.
  const dismissAll = async () => {
    setDismissing(true);
    const results = await Promise.allSettled(rows.map((r) => store.update(r, { status: 'dismissed' })));
    setDismissing(false);
    const done = rows.filter((_, i) => results[i].status === 'fulfilled');
    const failed = results.find((x): x is PromiseRejectedResult => x.status === 'rejected');
    const undo = () =>
      done.forEach((r) => {
        const cur = store.snapshot().items.find((i) => i.profile === r.profile && i.id === r.id);
        if (cur?.status === 'dismissed') void store.update(cur, { status: r.status });
      });
    toast(
      failed ? `Dismissed ${done.length} of ${rows.length}: ${errorText(failed.reason)}` : `${rows.length} dismissed`,
      { undo: done.length ? undo : undefined },
    );
  };
  const sendText = `Send all ${faq.length} FAQ answers`;
  const copyLabel = `Copy ${admins} access and limit requests`;
  const copyList = () => copyText(adminList(rows), `${admins} requests copied`);
  const both = faq.length >= 2 && admins >= 2;
  const fine = typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches;
  const batch =
    both || (fine && !filtered) ? (
      <span className="ov-more">
        <IconButton
          ref={more}
          icon="kebab-horizontal"
          label="More"
          aria-haspopup="menu"
          aria-expanded={menu}
          disabled={sending}
          onClick={() => setMenu(!menu)}
        />
        {menu && (
          <Menu trigger={more} onClose={() => setMenu(false)}>
            {faq.length >= 2 && (
              <MenuItem
                icon={sending ? 'loading' : 'send'}
                spin={sending}
                disabled={sending}
                onClick={() => {
                  setMenu(false);
                  void sendAll();
                }}
              >
                {sendText}
              </MenuItem>
            )}
            {admins >= 2 && (
              <MenuItem
                icon="copy"
                onClick={() => {
                  setMenu(false);
                  copyList();
                }}
              >
                {copyLabel}
              </MenuItem>
            )}
            {fine && (faq.length >= 2 || admins >= 2) && <MenuSeparator />}
            {fine && <MenuItem disabled>j k move, Enter open, s send, x skip</MenuItem>}
          </Menu>
        )}
      </span>
    ) : faq.length >= 2 ? (
      <Button small icon={sending ? 'loading' : 'send'} disabled={sending} onClick={() => void sendAll()}>
        {sendText}
      </Button>
    ) : admins >= 2 ? (
      <Button small icon="copy" onClick={copyList}>
        {copyLabel}
      </Button>
    ) : null;
  const dismiss = (
    <span className="ov-queue-filter">
      <FilterChip on onClick={onClear}>
        Older than {STALE_DAYS} days
      </FilterChip>
      <Button small icon={dismissing ? 'loading' : 'close'} disabled={dismissing} onClick={() => void dismissAll()}>
        Dismiss all {rows.length}
      </Button>
    </span>
  );
  return (
    <section>
      <SectionHead id="reply-queue" title="Replies" count={rows.length} action={filtered ? dismiss : batch} />
      <div className="as-group ov-queue-group">
        {rows.map((r) => (
          <Ask key={r.profile + r.id} row={r} onAsk={onAsk} />
        ))}
      </div>
    </section>
  );
}
