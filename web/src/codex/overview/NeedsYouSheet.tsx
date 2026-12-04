import { Fragment, useEffect, useState } from 'react';
import type { ItemRow } from '../data/sync';
import { Section, sectionCount } from '../../ui/Section';
import { Button, IconButton } from '../../ui/Button';
import { AskRow } from '../../ui/AskRow';
import { Row } from '../../ui/Row';
import { safeHref } from '../../ui/util';
import { Fold } from '../Fold';
import { CAP } from '../data/tasks/needsYou';
import type { Ignored } from '../data/tasks/review';
import { Sheet } from '../../ui/Sheet';
import { NeedsYou, needLine, type Need, type useNeedsYou } from '../NeedsYou';
import { askAction, needAction, sentText } from '../../../../shared/overview';
import { clearHistory } from '../replyHistory';
import type { SentReply } from '../data/store';
import { followUpText } from '../data/meetings/meetingMarkdown';
import { haptic } from '../../ui/haptic';
import { copyText, openTask, showSnack } from '../view';
import { ago } from '../../ui/util';
import { reviewedSince } from '../data/tasks/engine';
import { ReplyQueue, staleAsks } from './ReplyQueue';
import { taskTitle } from '../tasks/taskMeta';

// What the scan did not take as asks today, folded below Replies: the newest few, then Show all.
function IgnoredToday({ list }: { list: Ignored[] }) {
  const [all, setAll] = useState(false);
  return (
    <Fold id="ignored-today" title="Ignored today" count={list.length} remember={false}>
      <div className="as-group ov-queue-group">
        {(all ? list : list.slice(0, CAP)).map((e) => (
          <Row key={e.url} plain lines={1} title={e.from} meta={e.gist} action={<IconButton size="sm" icon="link-external" label="Open" href={safeHref(e.url)} />} />
        ))}
        {!all && list.length > CAP && <AskRow title={`Show all ${list.length}`} onClick={() => setAll(true)} />}
      </div>
    </Fold>
  );
}

// Needs you total, then Asks, Meetings, Replies and Ignored today in a bottom sheet, a centred dialog from 901px; "asks older than 3 days" narrows the queue to those asks.
export function NeedsYouSheet({ needs, queue, ignored, now, onClose, onAsk }: { needs: ReturnType<typeof useNeedsYou>; queue: ItemRow[]; ignored: Ignored[]; now: number; onClose: () => void; onAsk: (r: ItemRow) => void }) {
  const [onlyStale, setOnlyStale] = useState(false);
  const old = staleAsks(queue, now);
  const filtered = onlyStale && old.length > 0;
  useEffect(() => { if (onlyStale && !old.length) setOnlyStale(false); }, [onlyStale, old.length]);
  const showOld = () => {
    setOnlyStale(true);
    requestAnimationFrame(() => document.getElementById('reply-queue')?.scrollIntoView({ block: 'start' }));
  };
  return (
    <Sheet label="Needs you" onClose={onClose} className="as-dialog">
      <Section label="Needs you" count={sectionCount(needs.rows.length + queue.length)} />
      <NeedsYou n={needs} now={now} onShowOld={showOld} />
      <ReplyQueue rows={filtered ? old : queue} filtered={filtered} onClear={() => setOnlyStale(false)} onAsk={onAsk} />
      {!filtered && <IgnoredToday list={ignored} />}
    </Sheet>
  );
}

// The quiet inline button for a preview row's main action, from the shared needAction map; none for other kinds.
export function needButton(x: Need, n: Pick<ReturnType<typeof useNeedsYou>, 'runAgain' | 'dismissChat'>) {
  const act = needAction(x.kind);
  const button = (label: string, run: () => void, disabled = false) => <Button variant="plain" size="sm" disabled={disabled} onClick={run}>{label}</Button>;
  if (act === 'runAgain' && x.kind === 'failedJob') return button('Run again', () => { haptic('tap'); n.runAgain(x.job); }, !x.canRun);
  if (act === 'followUp' && x.kind === 'justEnded') return button('Copy follow-up', () => copyText(followUpText(x.meeting, x.actions), 'Follow-up copied'));
  if (act === 'dismiss' && x.kind === 'dm') return button('Dismiss', () => n.dismissChat(x.chat));
  return undefined;
}

export const askKey = (r: ItemRow) => `ask:${r.profile}:${r.id}`;

// Which Up next ask has its confirm block open (one at a time), whether its send runs and the last error.
export type Confirm = { key: string | null; busy: boolean; error: string };
export const CLOSED: Confirm = { key: null, busy: false, error: '' };
type Send = (id: string, edited: boolean, text?: string) => Promise<SentReply>;

// The first tap only opens the block; Send posts the draft once through the sheet's own send, an error keeps the block open.
export function confirmOps(set: (c: Confirm) => void, send: Send) {
  return {
    open: (key: string) => set({ key, busy: false, error: '' }),
    cancel: () => set(CLOSED),
    send: async (key: string, row: ItemRow) => {
      set({ key, busy: true, error: '' });
      try {
        const r = await send(row.id, false, (row.draft ?? '').trim());
        if (r.status === 'sent' || r.status === 'dry') clearHistory(row.people);
        haptic('success');
        showSnack(sentText(r.status));
        set(CLOSED);
      } catch (err) {
        set({ key, busy: false, error: (err as Error).message });
      }
    },
  };
}

type Ops = ReturnType<typeof confirmOps>;

// Under the ask row: who gets it, the exact draft, then Cancel and Send; Escape closes it.
export function AskConfirm({ row, c, ops }: { row: ItemRow; c: Confirm; ops: Ops }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !c.busy) ops.cancel(); };
    addEventListener('keydown', esc);
    return () => removeEventListener('keydown', esc);
  }, [c.busy, ops]);
  return (
    <div className="ov-confirm" role="group" aria-label="Confirm reply">
      <span className="ov-mail-line"><b>To</b>{row.people || 'Slack'}</span>
      <span className="ov-ask-draft ov-confirm-draft">{row.draft}</span>
      {c.error && <span className="ov-ask-err">Not sent: {c.error}</span>}
      <span className="ov-mail-foot">
        <Button size="sm" disabled={c.busy} onClick={ops.cancel}>Cancel</Button>
        <Button size="sm" variant="primary" icon={c.busy ? 'loading' : c.error ? 'refresh' : 'send'} disabled={c.busy} onClick={() => void ops.send(c.key!, row)}>{c.error ? 'Retry' : 'Send'}</Button>
      </span>
    </div>
  );
}

// One Needs you row in Up next, from its needsPreview key: it opens what its sheet row opens, with its main action inline.
// A Slack ask with a ready draft gets a quiet Send that opens the confirm block under it; only the block's Send posts.
export function needRow(key: string, needs: ReturnType<typeof useNeedsYou>, queue: ItemRow[], onSheet: () => void, c: Confirm = CLOSED, ops?: Ops) {
  const need = needs.rows.find((x) => x.keys[0] === key);
  if (need) {
    const l = needLine(need, onSheet);
    return <Row key={key} lines={1} title={l.title} meta={l.meta} onClick={l.open} action={needButton(need, needs)} />;
  }
  const r = queue.find((q) => askKey(q) === key)!;
  const open = c.key === key;
  const send = ops && askAction(r) === 'send';
  const row = <Row key={key} lines={1} title={taskTitle(r)} meta={`${r.people || (r.source === 'gmail' ? 'Gmail' : 'Slack')} · ${ago(reviewedSince(r))}`} onClick={() => openTask(r)}
    action={send && !open ? <Button variant="plain" size="sm" onClick={() => { haptic('tap'); ops.open(key); }}>Send</Button> : undefined} />;
  return open && send ? <Fragment key={key}>{row}<AskConfirm row={r} c={c} ops={ops} /></Fragment> : row;
}
