import { useAssistantStore } from '../data';
import type { ItemRow } from '../data/sync';
import { linksOf, type Meeting } from '../wiki/data/wiki';
import { linkDomain } from '../ask/data/links';
import { meetingEmpty, type MeetingState } from './data/meetings';
import { Button, EmptyState, ListRow, sectionCount, SectionHeader } from '../../ui';
import { Icon } from '../../ui/Icon';
import { ActionApproval, ActionRow, confirmAll } from './ActionRow';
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
      <SectionHeader label="Links" count={sectionCount(links.length)} />
      <div className="ui-group">
        {links.map((l) => (
          <ListRow
            size="nav"
            key={l.url}
            href={l.url}
            label={l.title}
            description={linkDomain(l.url)}
            trailing={<Icon name="link-external" small />}
          />
        ))}
      </div>
    </section>
  );
}

export function MyActions({
  m,
  mine,
  review,
  count,
  state,
  event,
}: {
  m: Meeting;
  mine: ItemRow[];
  review: ItemRow[];
  count: { done: number; total: number };
  state: MeetingState;
  event: boolean;
}) {
  if (!event && !mine.length && review.length) return null;
  return (
    <section className="mt-sec">
      <SectionHeader label="My actions" count={count.total > 0 ? `${count.done} of ${count.total} done` : undefined} />
      {mine.length > 0 && (
        <div className="mt-tasks">
          {mine.map((r) => (
            <ActionRow key={r.profile + r.id} row={r} meeting={m} />
          ))}
        </div>
      )}
      {event && <AddAction m={m} />}
      {!event && !mine.length && !review.length && (
        <EmptyState look="line" size="sm" {...meetingEmpty(state, 'actions')} />
      )}
    </section>
  );
}

export function ToReview({ m, review }: { m: Meeting; review: ItemRow[] }) {
  const store = useAssistantStore();
  if (!review.length) return null;
  return (
    <section className="mt-sec">
      <SectionHeader
        label="To review"
        count={sectionCount(review.length)}
        meta={
          review.length > 1 && (
            <Button small className="mt-sync" onClick={() => confirmAll(store, review)}>
              <Icon name="check-all" small /> Confirm all
            </Button>
          )
        }
      />
      <div className="mt-approvals">
        {review.map((r) => (
          <ActionApproval key={r.profile + r.id} row={r} meeting={m} />
        ))}
      </div>
    </section>
  );
}

// The summary with its pins under it, or the pins alone in a Pinned section when there is no summary yet.
export function SummarySections({
  m,
  prior,
  pins,
  state,
}: {
  m: Meeting;
  prior: Meeting[];
  pins: ItemRow[];
  state: MeetingState;
}) {
  return (
    <>
      <section className="mt-sec">
        <SectionHeader label="Summary" meta={m.summary && <SummaryFormat m={m} series={prior} />} />
        {m.summary ? (
          <PinnableSummary m={m} />
        ) : (
          <EmptyState look="line" size="sm" {...meetingEmpty(state, 'summary')} />
        )}
        {m.summary && pins.length > 0 && <PinList pins={pins} />}
      </section>
      {!m.summary && pins.length > 0 && (
        <section className="mt-sec">
          <SectionHeader label="Pinned" count={sectionCount(pins.length)} />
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
      <SectionHeader label="Decisions" count={sectionCount(decisions.length)} />
      <ul className="mt-decisions">
        {decisions.map((d, i) => (
          <li key={i}>
            {d} <RaiseWith text={d} profile={m.profile} people={raiseTo} />
          </li>
        ))}
      </ul>
    </section>
  );
}
