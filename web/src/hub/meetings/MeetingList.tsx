import { useMemo, useRef, useState } from 'react';
import { useAssistantData, useCodex } from '../data';
import { rowKey } from '../data/sync';
import { Button, EmptyState, FilterChip, RowList, sectionCount, SectionHeader, TokenField } from '../../ui';
import { ShowMore } from '../../ui/hooks/useWindow';
import { setView, useSpotBack, useView } from '../view';
import { Decisions } from './Decisions';
import { Load } from './Load';
import { Week } from './Week';
import { useScrolledHeader } from '../scrolledHeader';
import { CodexHead } from '../CodexHead';
import { useMinute } from '../tasks/split';
import { MeetingDays } from './list/MeetingDays';
import { ListMenu, type ListMode } from './list/ListMenu';
import { MeetingRow } from './list/MeetingRow';
import { TopicBar, TopicTimeline } from './list/Topics';
import { useMeetingChips } from './list/useMeetingChips';
import { useMeetingResults } from './list/useMeetingResults';
import { useMeetingTopics } from './list/useMeetingTopics';
import '../../styles/features/wiki.css';
import '../../styles/features/meetings.css';

export function MeetingsList({ onMenu }: { onMenu: () => void }) {
  const { meetings, facts, store } = useCodex();
  const { items } = useAssistantData();
  const pullRef = useRef<HTMLDivElement>(null);
  useSpotBack(pullRef, 'meetings');
  useScrolledHeader(pullRef, true);
  const { filter } = useView();
  const [query, setQuery] = useState('');
  const [topicBar, setTopicBar] = useState(false);
  const [mode, setMode] = useState<ListMode>('');
  const mine = useMemo(
    () => (filter === 'all' ? meetings : meetings.filter((m) => m.profile === filter)),
    [meetings, filter],
  );
  const myFacts = useMemo(
    () => (filter === 'all' ? facts : facts.filter((f) => f.profile === filter)),
    [facts, filter],
  );
  const { topics, active, fresh, addTopic, removeTopic, toggleTopic } = useMeetingTopics(mine, myFacts);
  const { chips, setFilters, toggleChip } = useMeetingChips();
  const now = useMinute();
  const { said, groups, total, shown, more, visible, counts } = useMeetingResults(mine, query, chips, active, now);
  const plain = !query && !chips.length && !active.length;
  const trackTopic = () => {
    if (topicBar && !active.length) return setTopicBar(false);
    setTopicBar(true);
    setTimeout(() => pullRef.current?.querySelector<HTMLInputElement>('.mt-topics input')?.focus());
  };
  return (
    <div className="wk narrow">
      <CodexHead
        title="Meetings"
        onMenu={onMenu}
        search={
          <TokenField
            className="hs-field"
            tokens={[]}
            onRemove={() => {}}
            enterKeyHint="search"
            value={query}
            placeholder="Search"
            aria-label="Search meetings"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
          />
        }
        menu={<ListMenu mode={mode} setMode={setMode} chips={chips} toggleChip={toggleChip} trackTopic={trackTopic} />}
      />
      <div className="wk-scroll" ref={pullRef}>
        {mode === 'log' ? (
          <Decisions meetings={mine} />
        ) : mode === 'load' ? (
          <Load meetings={mine} now={now} />
        ) : mode === 'week' ? (
          <Week meetings={mine} facts={myFacts} now={now} />
        ) : (
          <div className="mt-page mt-page-list">
            {chips.length > 0 && (
              <div className="mt-chips" role="group" aria-label="Filters">
                {chips.map((c) => (
                  <FilterChip key={c} on aria-pressed onClick={() => toggleChip(c)}>
                    {c}
                  </FilterChip>
                ))}
              </div>
            )}
            {(active.length > 0 || topicBar) && (
              <TopicBar
                topics={topics}
                active={active}
                fresh={fresh}
                onToggle={toggleTopic}
                onAdd={addTopic}
                onRemove={removeTopic}
              />
            )}
            {active.length === 1 && <TopicTimeline topic={active[0]} meetings={mine} facts={myFacts} />}
            <RowList label="Meetings" role="group">
              {plain ? (
                <MeetingDays meetings={mine} items={items} now={now} />
              ) : (
                visible.map((g) => (
                  <section key={g.label}>
                    <SectionHeader label={g.label} count={sectionCount(counts.get(g.label) ?? g.rows.length)} />
                    <div className="as-group">
                      {g.rows.map((m) => (
                        <MeetingRow
                          key={m.profile + m.id}
                          m={m}
                          now={now}
                          said={said.get(rowKey(m))}
                          query={query}
                          noDay
                        />
                      ))}
                    </div>
                  </section>
                ))
              )}
            </RowList>
            {!plain && <ShowMore shown={shown} total={total} onMore={more} />}
            {!groups.length && chips.length > 0 && (
              <EmptyState
                look="line"
                size="md"
                icon="calendar"
                area="meetings"
                title="No meetings match"
                hint="Try fewer filters"
                action={
                  <Button small onClick={() => setFilters([])}>
                    Clear filters
                  </Button>
                }
              />
            )}
            {!plain && !groups.length && !chips.length && (
              <EmptyState
                look="line"
                size="md"
                icon="calendar"
                area="meetings"
                title={query ? 'No meetings match' : 'No past meetings yet'}
                hint={
                  query
                    ? 'Search covers titles, people, notes, summaries, decisions and transcripts'
                    : 'Coming meetings are listed by day'
                }
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
