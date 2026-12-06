import { useEffect, useRef, useState } from 'react';
import { useAssistantStore } from '../data';
import { followUpText, toMarkdown } from '../data/meetings/meetingMarkdown';
import { parseWhen, stripWhen } from '../data/tasks/engine';
import type { ItemRow } from '../data/sync';
import { displayName, meetingState } from '../data/meetings/meetings';
import { when } from '../tasks/week/time';
import {
  Button,
  IconButton,
  Menu,
  MenuItem,
  MenuSeparator,
  Pressable,
  SectionHeader,
  TextField,
  toast,
} from '../../ui';
import { Icon } from '../../ui/Icon';
import { safeHref } from '../../ui/util';
import { Voice, useDictation } from '../../chat/composer/Voice';
import { unmadeActions } from '../../../../shared/wiki/noteActions';
import { shownTitle } from '../../../../shared/util';
import { clearNotesFocus, copyText, openSeries, setView } from '../view';
import { useFold } from '../sections';
import { ActionRow } from './ActionRow';
import { Series } from './Series';
import { MeetingNotes } from './MeetingNotes';
import { AskBar } from '../wiki/Wiki';
import { ask, meetingAsk, meetingAskText } from '../data/ask/ask';
import { rowKey } from '../data/sync';
import { hasContent } from '../data/meetings/meetingMarkdown';
import { Transcript, TalkTime, TranscriptButton, readable, useRead, type useTranscript } from './Transcript';
import type { Meeting } from '../data/wiki/wiki';

const titleOf = (t: string) => stripWhen(t, parseWhen(t)) || t;

function captureAction(store: ReturnType<typeof useAssistantStore>, m: Meeting, t: string) {
  return store.capture(titleOf(t), 'task', m.profile, parseWhen(t)?.at ?? null, { id: m.id, title: m.title });
}

export function AddAction({ m }: { m: Meeting }) {
  const store = useAssistantStore();
  const [text, setText] = useState('');
  const dictate = useDictation(text, setText);
  const add = () => {
    const t = text.trim();
    if (!t) return;
    void captureAction(store, m, t);
    setText('');
  };
  return (
    <form
      className="mt-add"
      onSubmit={(e) => {
        e.preventDefault();
        add();
      }}
    >
      <Icon name="add" small />
      <TextField
        bare
        value={text}
        placeholder="Add an action, like “send the slides friday”"
        aria-label="Add an action"
        onChange={(e) => setText(e.target.value)}
      />
      <Voice onText={dictate} />
    </form>
  );
}

// Marks a missing transcript as done, so the warning goes; Undo puts the previous value back.
export function dismissTranscript(store: ReturnType<typeof useAssistantStore>, m: Meeting) {
  void store.editRow('meetings', m, { transcript: 'done' });
  toast('Transcript dismissed', { undo: () => void store.editRow('meetings', m, { transcript: m.transcript }) });
}

// One line on where the meeting is, so an empty action list always has a reason.
export function StateLine({ m, now }: { m: Meeting; now: number }) {
  const store = useAssistantStore();
  const state = meetingState(m, now);
  const parts: string[] = [];
  if (state === 'upcoming') parts.push(`Starts ${when(m.starts_at!, now)}`);
  if (state === 'live') parts.push('In progress');
  if (state === 'waiting') parts.push('Waiting for the transcript');
  if (state === 'missing') parts.push('No transcript for this meeting');
  if (!parts.length) return null;
  return (
    <div className={`mt-state ${state}`}>
      <span>{parts.join(' · ')}</span>
      {(state === 'waiting' || state === 'missing') && (
        <TranscriptButton m={m} label={state === 'missing' ? 'Retry' : 'Read now'} />
      )}
      {state === 'missing' && (
        <Button small title="Nothing to add for this meeting" onClick={() => dismissTranscript(store, m)}>
          Dismiss
        </Button>
      )}
    </div>
  );
}

export function Notes({ m, editing, setEditing }: { m: Meeting; editing: boolean; setEditing: (on: boolean) => void }) {
  const [fresh] = useState(!m.notes);
  const box = useRef<HTMLDivElement>(null);
  useEffect(clearNotesFocus, []);
  useEffect(() => {
    if (editing) box.current?.querySelector('textarea')?.focus();
  }, [editing]);
  if (!m.notes && !editing)
    return (
      <Pressable className="mt-pending mt-add-notes" onClick={() => setEditing(true)}>
        <Icon name="add" small /> Add notes
      </Pressable>
    );
  return (
    <div
      ref={box}
      onBlur={(e) => {
        if (e.target instanceof HTMLTextAreaElement && !e.target.value) setEditing(false);
      }}
    >
      <MeetingNotes key={rowKey(m)} m={m} templates={fresh} />
    </div>
  );
}

export function NoteActions({ m, all }: { m: Meeting; all: ItemRow[] }) {
  const store = useAssistantStore();
  const [busy, setBusy] = useState(false);
  const lines = unmadeActions(
    m.notes ?? '',
    all.filter((r) => r.status === 'open' || r.status === 'done').map((r) => shownTitle(r)),
    titleOf,
  );
  if (!lines.length) return null;
  const make = async () => {
    setBusy(true);
    try {
      const rows = (await Promise.all(lines.map((t) => captureAction(store, m, t)))).filter((r) => r !== null);
      toast(lines.length === 1 ? 'Added 1 action' : `Added ${lines.length} actions`, {
        undo: () => rows.forEach((r) => void store.update(r, { deleted: 1 })),
      });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button small disabled={busy} onClick={() => void make()}>
      {lines.length === 1 ? 'Add 1 action' : `Add ${lines.length} actions`}
    </Button>
  );
}

type MenuProps = { m: Meeting; all: ItemRow[]; state: string; deleteNotes: () => void };

export function MeetingMenu({ m, all, state, deleteNotes }: MenuProps) {
  const [menu, setMenu] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const { busy: reading, read } = useRead(m);
  const link = m.calendar_url ? safeHref(m.calendar_url) : '';
  const copyable = hasContent(m, all);
  const canRead = state === 'done' && readable(m);
  return (
    <span className="mt-more">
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
          {link && (
            <MenuItem icon="calendar" href={link} onClick={() => setMenu(false)}>
              Open calendar
            </MenuItem>
          )}
          {copyable && (
            <MenuItem
              icon="mail"
              onClick={() => {
                setMenu(false);
                copyText(followUpText(m, all), 'Follow-up copied');
              }}
            >
              Copy follow-up
            </MenuItem>
          )}
          {copyable && (
            <MenuItem
              icon="copy"
              onClick={() => {
                setMenu(false);
                copyText(toMarkdown(m, all), 'Meeting copied');
              }}
            >
              Copy as Markdown
            </MenuItem>
          )}
          <MenuItem
            icon="sparkle"
            onClick={() => {
              setMenu(false);
              ask(meetingAsk(m, all, Date.now()), m.profile);
            }}
          >
            Ask Claude
          </MenuItem>
          {canRead && (
            <MenuItem
              icon={reading ? 'loading' : 'sync'}
              spin={reading}
              disabled={reading}
              onClick={() => {
                setMenu(false);
                void read();
              }}
            >
              {reading ? 'Reading' : 'Read again'}
            </MenuItem>
          )}
          {m.notes && <MenuSeparator />}
          {m.notes && (
            <MenuItem
              icon="trash"
              danger
              onClick={() => {
                setMenu(false);
                deleteNotes();
              }}
            >
              Delete notes
            </MenuItem>
          )}
        </Menu>
      )}
    </span>
  );
}

type MoreProps = {
  m: Meeting;
  all: ItemRow[];
  state: ReturnType<typeof meetingState>;
  prior: Meeting[];
  family: Meeting[];
  people: string[];
  decisions: string[];
  others: { who: string; what: string }[];
  count: { unassigned: number; dismissed: number };
  transcript: ReturnType<typeof useTranscript>;
  talkers: number;
};

// The folded Context group of a meeting: talk time, the series, the whole-series button and who was there.
function MeetingContext({
  m,
  all,
  prior,
  family,
  people,
  decisions,
  transcript,
  talkers,
}: Pick<MoreProps, 'm' | 'all' | 'prior' | 'family' | 'people' | 'decisions' | 'transcript' | 'talkers'>) {
  const ctx = useFold('meeting-context');
  const ctxCount = (talkers ? 1 : 0) + (prior.length ? 1 : 0) + (family.length >= 2 ? 1 : 0) + (people.length ? 1 : 0);
  if (!ctxCount) return null;
  return (
    <section>
      <SectionHeader label="Context" count={ctxCount} {...ctx} />
      {ctx.open && (
        <div className="ov-fold">
          {transcript?.text && (
            <TalkTime
              text={transcript.text}
              actions={all.filter((r) => r.status !== 'dismissed').length}
              decisions={decisions.length}
            />
          )}
          <Series m={m} prior={prior} />
          {family.length >= 2 && (
            <div className="mt-chips">
              <Button small title="Open the whole series" onClick={() => openSeries(m)}>
                {family[0].title} · {family.length}
              </Button>
            </div>
          )}
          {people.length > 0 && (
            <div className="mt-people">
              <span>
                {people.slice(0, 3).map((p, i) => (
                  <span key={p}>
                    {i > 0 && ', '}
                    <Pressable className="mt-person" onClick={() => setView({ person: p })}>
                      {displayName(p)}
                    </Pressable>
                  </span>
                ))}
                {people.length > 3 ? ` and ${people.length - 3} more` : ''}
              </span>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export function MeetingMore({
  m,
  all,
  state,
  prior,
  family,
  people,
  decisions,
  others,
  count,
  transcript,
  talkers,
}: MoreProps) {
  const by = (st: string) => all.filter((r) => r.status === st);
  const unassigned = useFold('meeting-unassigned', false);
  const othersFold = useFold('meeting-others', false);
  const notMine = useFold('meeting-not-mine', false);
  return (
    <>
      <AddAction m={m} />
      <MeetingContext
        m={m}
        all={all}
        prior={prior}
        family={family}
        people={people}
        decisions={decisions}
        transcript={transcript}
        talkers={talkers}
      />

      {count.unassigned > 0 && (
        <section>
          <SectionHeader label="Unassigned" count={count.unassigned} {...unassigned} />
          {unassigned.open && (
            <div className="ov-fold">
              <div className="mt-tasks">
                {by('unassigned').map((r) => (
                  <ActionRow key={r.profile + r.id} row={r} meeting={m} />
                ))}
              </div>
            </div>
          )}
        </section>
      )}
      {others.length > 0 && (
        <section>
          <SectionHeader label="Others took" count={others.length} {...othersFold} />
          {othersFold.open && (
            <div className="ov-fold">
              <ul className="mt-others">
                {others.map((o, i) => (
                  <li key={i}>
                    <b>{o.who}</b> {o.what}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}
      {count.dismissed > 0 && (
        <section>
          <SectionHeader label="Not mine" count={count.dismissed} {...notMine} />
          {notMine.open && (
            <div className="ov-fold">
              <div className="mt-tasks">
                {by('dismissed').map((r) => (
                  <ActionRow key={r.profile + r.id} row={r} meeting={m} />
                ))}
              </div>
            </div>
          )}
        </section>
      )}
      {state === 'done' && <Transcript key={rowKey(m)} at={rowKey(m)} got={transcript} />}
      <AskBar placeholder="Ask about this meeting" onAsk={(q) => ask(meetingAskText(q, m, all), m.profile)} />
    </>
  );
}
