import { useMemo, useState } from 'react';
import { IconButton } from '../../ui/Button';
import { Row } from '../../ui/Row';
import { EmptyState } from '../../ui/Panel';
import { ShowMore, useWindow } from '../../ui/useWindow';
import { decisionsMarkdown } from '../data/meetings/meetingMarkdown';
import { decisionLog, type Meeting } from '../data/wiki/wiki';
import { decisionsWith, peopleOf } from '../data/meetings/meetings';
import { meetingTitle } from '../../../../shared/util';
import { when } from '../tasks/time';
import { copyText, openMeeting } from '../view';

export function Decisions({ meetings }: { meetings: Meeting[] }) {
  const [person, setPerson] = useState('');
  const log = useMemo(() => decisionLog(meetings), [meetings]);
  const people = useMemo(() => [...new Map(log.flatMap((d) => peopleOf(d.meeting)).reverse().map((p) => [p.toLowerCase(), p])).values()].sort((a, b) => a.localeCompare(b)), [log]);
  const who = people.includes(person) ? person : '';
  const rows = decisionsWith(log, who);
  const [shown, more] = useWindow(who);
  const copy = () => copyText(decisionsMarkdown(rows), 'Decisions copied');
  return (
    <div className="mt-log">
      {(people.length > 0 || rows.length > 0) && (
        <div className="mt-log-bar">
          {people.length > 0 && <select value={who} aria-label="Filter by person" onChange={(e) => setPerson(e.target.value)}>
            <option value="">Everyone</option>
            {people.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>}
          {rows.length > 0 && <IconButton icon="copy" label="Copy as Markdown" onClick={copy} />}
        </div>
      )}
      {rows.length > 0 && (
        <div className="as-group">
          {rows.slice(0, shown).map((d, i) => <Row key={`${d.meeting.profile}:${d.meeting.id}:${i}`} lines={2} title={d.text} meta={`${meetingTitle(d.meeting)} · ${when(d.at)}`} onClick={() => openMeeting(d.meeting)} />)}
        </div>
      )}
      <ShowMore shown={shown} total={rows.length} onMore={more} />
      {!rows.length &&<EmptyState size="sm" icon="check" title={who ? 'No decisions with this person' : 'No decisions yet'} hint="Decisions come from the meeting summaries" />}
    </div>
  );
}
