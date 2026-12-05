import { useEffect, useMemo, useRef, useState } from 'react';
import { useAssistantStore, useAssistantData, useCodex } from '../data';
import { rowKey } from '../data/sync';
import { listOf, othersOf, type Meeting } from '../data/wiki/wiki';
import { actionCount, actionsOf, isEvent, isSolo, meetingState, myActions, pageMeta, peopleOf, pinsOf, seriesMeetings, seriesOf, seriesTitleOf } from '../data/meetings/meetings';
import { useMinute } from '../tasks/split';
import { Button, IconButton } from '../../ui/Button';
import { Section } from '../../ui/Section';
import { safeHref } from '../../ui/util';
import { clearTranscriptQuery, notesFocusFor, setView, showSnack, transcriptQueryFor, useEscapeBack } from '../view';
import { Prep } from './Prep';
import { MeetingMenu, MeetingMore, NoteActions, Notes, StateLine } from './MeetingPageParts';
import { DecisionsSection, LinksSection, MyActions, SummarySections, ToReview } from './MeetingSections';
import { recentPeople } from '../data/meetings/points';
import { talkTime } from '../data/meetings/talkTime';
import { RoomMic, useTranscript } from './Transcript';
import { meetingTitle } from '../../../../shared/util';

export function MeetingPage({ m }: { m: Meeting }) {
  const store = useAssistantStore();
  const snap = useAssistantData();
  const { meetings } = useCodex();
  const prior = useMemo(() => seriesOf(meetings, m), [meetings, m]);
  const all = actionsOf(snap.items, m);
  const mine = myActions(all);
  const review = all.filter((r) => r.status === 'suggested');
  const pins = pinsOf(all, [m]);
  const count = actionCount(snap.items, m);
  const others = othersOf(m);
  const decisions = listOf(m.decisions);
  const people = peopleOf(m);
  const raiseTo = recentPeople(meetings, m.profile, m);
  const now = useMinute();
  const state = meetingState(m, now);
  const event = isEvent(m);
  const transcript = useTranscript(m, state === 'done');
  const talkers = useMemo(() => (transcript?.text ? talkTime(transcript.text).length : 0), [transcript?.text]);
  const family = useMemo(() => seriesMeetings(meetings, m.profile, seriesTitleOf(m), now), [meetings, m, now]);
  const back = () => setView({ open: null });
  useEscapeBack(back);
  const [editing, setEditing] = useState(() => notesFocusFor(rowKey(m)));
  const [moreOpen, setMoreOpen] = useState(() => !!transcriptQueryFor(rowKey(m)));
  useEffect(clearTranscriptQuery, []);
  const notesBox = useRef<HTMLElement>(null);
  const link = m.calendar_url ? safeHref(m.calendar_url) : '';
  const takeNotes = () => {
    setEditing(true);
    notesBox.current?.scrollIntoView({ block: 'center' });
    notesBox.current?.querySelector('textarea')?.focus();
  };
  const deleteNotes = () => {
    const previous = m.notes;
    void store.editRow('meetings', m, { notes: '' });
    setEditing(false);
    showSnack('Notes deleted', () => void store.editRow('meetings', m, { notes: previous }));
  };
  const meta = pageMeta(m, event);
  const notes = (
    <section className="mt-sec" ref={notesBox}>
      <h2>My notes</h2>
      <Notes m={m} editing={editing} setEditing={setEditing} />
      <NoteActions m={m} all={all} />
    </section>
  );
  return (
    <div className="wk narrow">
      <header className="wk-head">
        <IconButton icon="arrow-left" label="Back" title={event ? 'Back' : 'Back to meetings'} onClick={back} />
        <Button variant="plain" size="sm" onClick={back}>{event ? 'Event' : 'Meetings'}</Button>
      </header>
      <div className="wk-scroll">
        <article className="mt-page">
          <div className="mt-title">
            <Section label={meetingTitle(m)} action={(
              <>
                {state === 'live' && link && !event
                  ? <Button variant="filled" size="sm" icon="device-camera-video" href={link} target="_blank" rel="noreferrer">Join</Button>
                  : <Button variant="filled" size="sm" icon="edit" onClick={takeNotes}>Notes</Button>}
                <MeetingMenu m={m} all={all} state={state} deleteNotes={deleteNotes} />
              </>
            )} />
          </div>
          {meta && <p className="mt-meta">{meta}</p>}
          {state !== 'done' && <StateLine m={m} now={now} />}
          {m.room && m.room_me == null && <RoomMic m={m} />}

          <LinksSection m={m} />

          {event && notes}

          <MyActions m={m} mine={mine} review={review} count={count} state={state} event={event} />

          {!event && (
            <>
              <ToReview m={m} review={review} />
              <SummarySections m={m} prior={prior} pins={pins} state={state} />
              <DecisionsSection m={m} decisions={decisions} raiseTo={raiseTo} />
              {(state === 'upcoming' || state === 'live') && !isSolo(m) && <Prep m={m} section />}

              {notes}
            </>
          )}

          {!event && <Section label="More" open={moreOpen} onToggle={() => setMoreOpen(!moreOpen)} />}
          {!event && moreOpen && <MeetingMore m={m} all={all} state={state} prior={prior} family={family} people={people} decisions={decisions} others={others} count={count} transcript={transcript} talkers={talkers} />}
        </article>
      </div>
    </div>
  );
}
