import { useMemo, useState } from 'react';
import { queryWords, rowMatcher, type Fact, type Meeting } from '../../data/wiki/wiki';
import { openQuestions, topicTimeline, type Question } from '../../data/meetings/meetings';
import { when } from '../../tasks/week/time';
import { Icon } from '../../../ui/Icon';
import { IconButton, ListRow, Pressable, TextField, Tooltip } from '../../../ui';
import { openMeeting, setView } from '../../view';
import { OpenQuestions } from '../OpenQuestions';

export function TopicBar({
  topics,
  active,
  fresh,
  onToggle,
  onAdd,
  onRemove,
}: {
  topics: string[];
  active: string[];
  fresh: Record<string, number>;
  onToggle: (t: string) => void;
  onAdd: (t: string) => void;
  onRemove: (t: string) => void;
}) {
  const [text, setText] = useState('');
  return (
    <div className="mt-topics">
      {topics.map((t) => (
        <span key={t} className="mt-topic">
          <Tooltip
            text={
              fresh[t] > 0
                ? `Show only meetings on this topic · ${fresh[t]} new since your last visit`
                : 'Show only meetings on this topic'
            }
          >
            <Pressable
              className={`chip pill${active.includes(t) ? '' : ' outline'}`}
              aria-pressed={active.includes(t)}
              onClick={() => onToggle(t)}
            >
              {t}
              {fresh[t] > 0 && <span className="mt-topic-new">{fresh[t]}</span>}
            </Pressable>
          </Tooltip>
          <IconButton icon="close" label={`Stop tracking ${t}`} onClick={() => onRemove(t)} />
        </span>
      ))}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onAdd(text.trim().toLowerCase());
          setText('');
        }}
      >
        <TextField
          bare
          value={text}
          placeholder="Track a topic"
          aria-label="Track a topic"
          onChange={(e) => setText(e.target.value)}
        />
      </form>
    </div>
  );
}

export function TopicTimeline({ topic, meetings, facts }: { topic: string; meetings: Meeting[]; facts: Fact[] }) {
  const { entries } = useMemo(() => topicTimeline(topic, meetings, facts), [topic, meetings, facts]);
  const questions = useMemo(
    () =>
      openQuestions(meetings).filter(
        rowMatcher<Question>(queryWords(topic), 'question', (q) => [q.text, q.meeting.title]),
      ),
    [topic, meetings],
  );
  if (!entries.length && !questions.length) return null;
  return (
    <>
      <OpenQuestions questions={questions} />
      <section>
        {entries.map((e, i) => (
          <ListRow
            size="nav"
            key={i}
            icon={<Icon name={e.kind === 'claim' ? 'book' : e.kind === 'decision' ? 'check' : 'calendar'} small />}
            label={e.text}
            trailing={when(e.at)}
            onClick={() =>
              e.meeting
                ? openMeeting(e.meeting)
                : setView({ list: 'wiki', open: e.fact?.page_id ?? null, anchor: null })
            }
            tabIndex={0}
          />
        ))}
      </section>
    </>
  );
}
