import { useAssistantStore } from '../data';
import type { ItemRow } from '../data/sync';
import { linksOf, type Meeting } from '../data/wiki/wiki';
import { linkDomain } from '../data/ask/links';
import { meetingEmpty, type MeetingState } from '../data/meetings/meetings';
import { Row } from '../../ui/Row';
import { Button } from '../../ui/Button';
import { Section, sectionCount } from '../../ui/Section';
import { Icon } from '../../ui/Icon';
import { EmptyState } from '../../ui/Panel';
import { ActionRow, confirmAll } from './ActionRow';
import { PinList, PinnableSummary } from './Pins';
import { AddAction } from './MeetingPageParts';
import { RaiseWith } from './Raise';
import { SummaryFormat } from './Transcript';

// The meeting page's sections, each rendered only when it has something to show.

export function LinksSection({ m }: { m: Meeting }) {
  const links = linksOf(m);
  if (!links.length) return null;
  return (
    <section className="mt-sec">
      <Section label="Links" count={sectionCount(links.length)} />
      <div className="ui-group">{links.map((l) => <Row key={l.url} href={l.url} title={l.title} meta={linkDomain(l.url)} trailing={<Icon name="link-external" small />} />)}</div>
    </section>
  );
}

export function MyActions({ m, mine, review, count, state, event }: { m: Meeting; mine: ItemRow[]; review: ItemRow[]; count: { done: number; total: number }; state: MeetingState; event: boolean }) {
  return (
    <section className="mt-sec">
      <Section label="My actions" count={count.total > 0 ? `${count.done} of ${count.total} done` : undefined} />
      {mine.length > 0 && <div className="mt-tasks">{mine.map((r) => <ActionRow key={r.profile + r.id} row={r} meeting={m} />)}</div>}
      {event && <AddAction m={m} />}
      {!event && !mine.length && !review.length && <EmptyState size="sm" {...meetingEmpty(state, 'actions')} />}
    </section>
  );
}

export function ToReview({ m, review }: { m: Meeting; review: ItemRow[] }) {
  const store = useAssistantStore();
  if (!review.length) return null;
  return (
    <section className="mt-sec">
      <Section label="To review" count={sectionCount(review.length)} action={review.length > 1 && <Button size="sm" className="mt-sync" onClick={() => confirmAll(store, review)}><Icon name="check-all" small /> Confirm all</Button>} />
      <div className="mt-tasks">{review.map((r) => <ActionRow key={r.profile + r.id} row={r} meeting={m} />)}</div>
    </section>
  );
}

// The summary with its pins under it, or the pins alone in a Pinned section when there is no summary yet.
export function SummarySections({ m, prior, pins, state }: { m: Meeting; prior: Meeting[]; pins: ItemRow[]; state: MeetingState }) {
  return (
    <>
      <section className="mt-sec">
        <Section label="Summary" action={m.summary && <SummaryFormat m={m} series={prior} />} />
        {m.summary ? <PinnableSummary m={m} /> : <EmptyState size="sm" {...meetingEmpty(state, 'summary')} />}
        {m.summary && pins.length > 0 && <PinList pins={pins} />}
      </section>
      {!m.summary && pins.length > 0 && (
        <section className="mt-sec">
          <Section label="Pinned" count={sectionCount(pins.length)} />
          <PinList pins={pins} />
        </section>
      )}
    </>
  );
}

export function DecisionsSection({ m, decisions, raiseTo }: { m: Meeting; decisions: string[]; raiseTo: string[] }) {
  if (!decisions.length) return null;
  return (
    <section className="mt-sec">
      <Section label="Decisions" count={sectionCount(decisions.length)} />
      <ul className="mt-decisions">{decisions.map((d, i) => <li key={i}>{d} <RaiseWith text={d} profile={m.profile} people={raiseTo} /></li>)}</ul>
    </section>
  );
}
