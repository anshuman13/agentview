import { useEffect, useState } from 'react';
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
import { needAction, needsPreview } from '../../../../shared/overview';
import { followUpText } from '../data/meetings/meetingMarkdown';
import { haptic } from '../../ui/haptic';
import { copyText, openTask } from '../view';
import { ago } from '../../ui/util';
import { reviewedSince } from '../data/tasks/engine';
import { ReplyQueue, staleAsks } from './ReplyQueue';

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

// Overview's Needs you: the count, the first 3 rows (ended meetings, then Needs you, then Replies), each opening what its
// sheet row opens with its main action inline, and "Show all N" opening the sheet. Hidden at 0.
export function NeedsPreview({ needs, queue, onSheet }: { needs: ReturnType<typeof useNeedsYou>; queue: ItemRow[]; onSheet: () => void }) {
  const askKey = (r: ItemRow) => `ask:${r.profile}:${r.id}`;
  const pick = needsPreview(needs.rows.map((x) => ({ key: x.keys[0], kind: x.kind })), queue.map((r) => ({ key: askKey(r) })));
  if (!pick.total) return null;
  const rowOf = (key: string) => {
    const need = needs.rows.find((x) => x.keys[0] === key);
    if (need) {
      const l = needLine(need, onSheet);
      return <Row key={key} lines={1} title={l.title} meta={l.meta} onClick={l.open} action={needButton(need, needs)} />;
    }
    const r = queue.find((q) => askKey(q) === key)!;
    return <Row key={key} lines={1} title={r.title} meta={`${r.people || (r.source === 'gmail' ? 'Gmail' : 'Slack')} · ${ago(reviewedSince(r))}`} onClick={() => openTask(r)} />;
  };
  return (
    <section className="ov-needs">
      <Section label="Needs you" count={sectionCount(pick.total)} />
      <div className="as-group">
        {pick.keys.map(rowOf)}
        {pick.total > pick.keys.length && <AskRow title={`Show all ${pick.total}`} onClick={onSheet} />}
      </div>
    </section>
  );
}
