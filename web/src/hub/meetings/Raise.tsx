import { useEffect, useState } from 'react';
import { useAssistantData, useAssistantStore, useCodex } from '../data';
import { POINT, RAISED, endedPoints, firstName, pointMeeting, pointsOf } from '../data/meetings/points';
import { splitTitle } from '../tasks/data/engine';
import { meetingTitle, shownTitle } from '../../../../shared/util';
import type { AssistantStore } from '../data/store';
import type { ItemRow, Profile } from '../data/sync';
import { Icon } from '../../ui/Icon';
import { Button, IconButton, Pressable, TextField, toast, Tooltip } from '../../ui';
import { when } from '../tasks/week/time';
import { openMeeting } from '../view';
import '../../styles/features/wiki.css';
import '../../styles/features/meetings.css';

export async function raise(store: AssistantStore, text: string, person: string, profile: Profile) {
  const t = splitTitle(text);
  if (
    pointsOf(store.snapshot().items, person).some(
      (r) => r.profile === profile && r.title === t.title && (r.text ?? null) === t.text,
    )
  ) {
    toast(`Already raised with ${firstName(person)}`);
    return true;
  }
  try {
    const row = await store.capture(text, 'note', profile);
    await store.update(row, { status: POINT, source: 'raise', people: person });
    toast(`Raise with ${firstName(person)} next time`, { undo: () => void store.update(row, { deleted: 1 }) });
    return true;
  } catch {
    toast('Not saved');
    return false;
  }
}

// Marks open points raised once the meeting they wait for has ended.
export function useMarkRaised() {
  const store = useAssistantStore();
  const snap = useAssistantData();
  useEffect(() => {
    for (const r of endedPoints(snap.items, snap.meetings)) void store.update(r, { status: RAISED });
  }, [store, snap.items, snap.meetings]);
}

// A Raise button that opens a row of recent attendees to raise the text with.
export function RaiseWith({
  text,
  profile,
  people,
  className,
}: {
  text: string;
  profile: Profile;
  people: string[];
  className?: string;
}) {
  const store = useAssistantStore();
  const [open, setOpen] = useState(false);
  if (!people.length || !text.trim()) return null;
  if (!open && className)
    return (
      <Tooltip text="Raise next time">
        <Pressable className={className} onClick={() => setOpen(true)}>
          <Icon name="comment" small /> Raise
        </Pressable>
      </Tooltip>
    );
  if (!open)
    return (
      <Button variant="ghost" small icon="comment" title="Raise next time" onClick={() => setOpen(true)}>
        Raise
      </Button>
    );
  return (
    <span className="mt-raise">
      {people.map((p) => (
        <Button
          key={p}
          small
          onClick={() => {
            setOpen(false);
            void raise(store, text.trim(), p, profile);
          }}
        >
          Raise with {firstName(p)}
        </Button>
      ))}
      <IconButton icon="close" label="Close" onClick={() => setOpen(false)} />
    </span>
  );
}

export function AddPoint({ person, profile }: { person: string; profile: Profile }) {
  const store = useAssistantStore();
  const [text, setText] = useState('');
  const add = () => {
    const t = text.trim();
    if (!t) return;
    void raise(store, t, person, profile);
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
      <Icon name="comment" small />
      <TextField
        bare
        value={text}
        placeholder={`Raise with ${firstName(person)}`}
        aria-label={`Raise with ${firstName(person)}`}
        onChange={(e) => setText(e.target.value)}
      />
    </form>
  );
}

export function PointList({
  points,
  person = true,
  meeting = true,
}: {
  points: ItemRow[];
  person?: boolean;
  meeting?: boolean;
}) {
  const store = useAssistantStore();
  const { meetings } = useCodex();
  const tick = (r: ItemRow) => {
    void store.update(r, { status: RAISED });
    toast('Raised', { undo: () => void store.update(r, { status: POINT }) });
  };
  return (
    <ul className="wk-claims">
      {points.map((r) => {
        const m = meeting ? pointMeeting(r, meetings) : undefined;
        return (
          <li key={r.profile + r.id} className="wk-claim">
            <span className="wk-claim-text">
              {person && <b>{firstName(r.people ?? '')}: </b>}
              {shownTitle(r)}
            </span>
            <span className="wk-claim-foot">
              {m && (
                <Pressable className="mt-person" onClick={() => openMeeting(m)}>
                  {meetingTitle(m)} · {when(m.starts_at!, Date.now(), true)}
                </Pressable>
              )}
              <Button
                variant="ghost"
                small
                icon="check"
                aria-label={`Raised ${shownTitle(r)}`}
                onClick={(e) => {
                  e.stopPropagation();
                  tick(r);
                }}
              >
                Raised
              </Button>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
