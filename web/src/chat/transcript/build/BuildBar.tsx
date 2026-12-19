import { useEffect, useState } from 'react';
import type { ChatEvent, SpawnedBuild } from '../../../../../shared/protocol';
import { send } from '../../../app/store';
import { Button, ListRow, RowList } from '../../../ui';
import { showChat } from '../../../sessions/openChat';
import { fetchSpawnedBuilds } from '../../chatApi';
import { buildRows, openBuilds } from './buildCardLogic';
import { SpecButton } from '../../../app/openSpec';
import { BUILD_TOOL } from '../rows/steps';

// The rows the bar shows before Show all.
const FIRST = 3;

// Pinned under the chat header while a build this chat started is open: one wrapped row per build with its spec, task
// and last round, and Build all or Resume, Open spec and the state in the trailing slot; a click opens the build chat.
// It shows the first three with Show all, and never takes more than a third of the transcript (it scrolls inside).
export function BuildBar({ sessionId, events }: { sessionId: string | null; events: ChatEvent[] }) {
  const [builds, setBuilds] = useState<SpawnedBuild[]>([]);
  const [all, setAll] = useState(false);
  const [sent, setSent] = useState<string[]>([]);
  const started = events.filter((e) => e.kind === 'tool_use' && e.name === BUILD_TOOL).length;
  const rows = buildRows(openBuilds(builds));
  const open = rows.length > 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: started is the trigger: a new build reloads the list
  useEffect(() => {
    if (!sessionId) return setBuilds([]);
    let live = true;
    const load = () =>
      fetchSpawnedBuilds(sessionId)
        .then((b) => {
          if (live) setBuilds(b);
        })
        .catch(() => {
          // The last list stays; the next poll asks again.
        });
    void load();
    const every = open ? setInterval(load, 30_000) : undefined;
    return () => {
      live = false;
      clearInterval(every);
    };
  }, [sessionId, started, open]);
  if (!open) return null;
  const shown = all ? rows : rows.slice(0, FIRST);
  return (
    <div className="tr-buildbar">
      <RowList label="Builds from this chat">
        {shown.map((b) => {
          const resume = b.resume;
          const key = resume && `${resume.run}:${b.status}`;
          return (
            <ListRow
              key={b.sessionId}
              size="nav"
              className="tr-buildbar-row"
              icon="tools"
              label={b.title}
              description={b.meta || undefined}
              trailing={
                <>
                  {resume && key && !sent.includes(key) && (
                    <Button
                      small
                      tabIndex={-1}
                      onClick={(e) => {
                        e.stopPropagation();
                        send({ type: 'run', run: resume.run, op: 'resume' }, resume.chat);
                        setSent((s) => [...s, key]);
                      }}
                    >
                      {resume.label}
                    </Button>
                  )}
                  {b.spec && <SpecButton path={b.spec} inRow />}
                  <span className={`chat-run ${b.needs ? 'warn' : ''}`}>{b.status}</span>
                </>
              }
              onClick={() =>
                showChat(b.chatId ? { chatId: b.chatId, sessionId: b.sessionId } : { sessionId: b.sessionId })
              }
            />
          );
        })}
      </RowList>
      {rows.length > FIRST && (
        <Button variant="ghost" small className="tr-buildbar-more" onClick={() => setAll(!all)}>
          {all ? 'Show less' : `Show all ${rows.length}`}
        </Button>
      )}
    </div>
  );
}
