import { useEffect, useState } from 'react';
import type { ChatEvent, SpawnedBuild } from '../../../../../shared/protocol';
import { ListRow, RowList } from '../../../ui';
import { showChat } from '../../../sessions/openChat';
import { fetchSpawnedBuilds } from '../../chatApi';
import { buildRows, openBuilds } from './buildCardLogic';
import { SpecButton } from '../../../app/openSpec';
import { BUILD_TOOL } from '../rows/steps';

// Pinned under the chat header while a build this chat started is open: rows with the spec, task and last round, the
// state and Open spec in the trailing slot; a click opens the build chat.
export function BuildBar({ sessionId, events }: { sessionId: string | null; events: ChatEvent[] }) {
  const [builds, setBuilds] = useState<SpawnedBuild[]>([]);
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
  return (
    <RowList label="Builds from this chat" className="tr-buildbar">
      {rows.map((b) => (
        <ListRow
          key={b.sessionId}
          size="nav"
          className="tr-buildbar-row"
          icon="tools"
          label={b.title}
          description={b.meta || undefined}
          trailing={
            <>
              {b.spec && <SpecButton path={b.spec} inRow />}
              <span className={`chat-run ${b.needs ? 'warn' : ''}`}>{b.status}</span>
            </>
          }
          onClick={() => showChat(b.chatId ? { chatId: b.chatId, sessionId: b.sessionId } : { sessionId: b.sessionId })}
        />
      ))}
    </RowList>
  );
}
