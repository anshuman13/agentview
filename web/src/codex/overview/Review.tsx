import { useAssistantData, useAssistantStore } from '../data';
import { isSaid } from '../data/sync';
import type { ItemRow } from '../data/sync';
import { channelOf } from '../tasks/taskSource';
import { Button, SectionHeader } from '../../ui';
import { setView } from '../view';
import { ActionRow, confirmAll, dismissAll } from '../meetings/ActionRow';
import { actionGroups, meetingGroupTitle } from '../../../../shared/chat/actionMenu';

// Suggested actions grouped by meeting, or by source for Slack and Gmail asks, each group with Confirm all.
// The hub gives my own promises from Slack and Gmail a said: id, and they group apart as "You said".
export function Review({ rows }: { rows: ItemRow[] }) {
  const store = useAssistantStore();
  const { meetings } = useAssistantData();
  return actionGroups(rows).map(({ key, rows: g }) => {
    const meeting = g[0].meeting_id
      ? meetings.find((m) => m.profile === g[0].profile && m.id === g[0].meeting_id)
      : undefined;
    return (
      <section key={key}>
        {g[0].meeting_id ? (
          <SectionHeader
            label={`Is this yours? · ${meetingGroupTitle(meeting?.title, g[0].people)}`}
            meta={
              <Button
                variant="ghost"
                small
                onClick={() => setView({ list: 'meetings', open: `${g[0].profile}:${g[0].meeting_id}` })}
              >
                Open meeting
              </Button>
            }
          />
        ) : (
          <SectionHeader label={`${isSaid(g[0]) ? 'You said' : 'Is this yours?'} · ${channelOf(g[0]).label}`} />
        )}
        <div className="as-group">
          {g.map((r) => (
            <ActionRow key={r.profile + r.id} row={r} meeting={meeting} />
          ))}
          {g.length > 1 && (
            <div className="as-group-all">
              <Button variant="primary" small icon="check-all" onClick={() => confirmAll(store, g)}>
                Confirm all {g.length}
              </Button>
              <Button variant="ghost" small icon="close" onClick={() => dismissAll(store, g)}>
                Dismiss all {g.length}
              </Button>
            </div>
          )}
        </div>
      </section>
    );
  });
}
