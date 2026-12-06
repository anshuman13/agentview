import { useEffect, useRef, useState } from 'react';
import type { SpawnedBuild } from '../../../../shared/protocol';
import { Icon } from '../../ui/Icon';
import { ListRow, MenuItem, Tooltip } from '../../ui';
import { fetchSpawnedBuilds } from '../../chat/chatApi';
import { buildRows } from '../../chat/transcript/build/buildCardLogic';
import { showChat } from '../openChat';
import { notice } from '../../app/store';
import { removeRequest } from '../pickers/folders';
import type { BuildsState } from '../pickers/folders';

// Every build a chat started, as indented rows under its row; a tap opens the build chat. Running, Done and Stopped
// show as an icon in the trailing slot (the word is its label); other states (Writing spec, Needs you) lead the
// description, so the slot and its actions never move.
const STATE_ICON: Record<string, string> = { Running: 'sync', Done: 'check', Stopped: 'debug-stop' };

export function BuildRows({
  sessionId,
  members,
  state,
}: {
  sessionId?: string;
  members?: string[];
  state: BuildsState;
}) {
  const [builds, setBuilds] = useState<SpawnedBuild[]>([]);
  const has = !!sessionId && (!!members?.length || !!state);
  const reload = useRef(() => {});
  useEffect(() => {
    if (!has) return setBuilds([]);
    let live = true;
    const load = () =>
      fetchSpawnedBuilds(sessionId)
        .then((b) => {
          if (live) setBuilds(b);
        })
        .catch(() => {});
    reload.current = load;
    load();
    const every = setInterval(load, 30_000);
    return () => {
      live = false;
      clearInterval(every);
    };
  }, [has, sessionId, state, members?.length]);
  const rows = buildRows(builds);
  if (!has || !rows.length) return null;
  return (
    <>
      {rows.map((b) => (
        <ListRow
          key={b.sessionId}
          size="nav"
          indent={3}
          className="chat-row chat-build"
          data-chat-row
          icon="tools"
          label={b.title}
          description={
            STATE_ICON[b.status] ? (
              b.meta || undefined
            ) : (
              <>
                <span className={`chat-run ${b.needs ? 'warn' : ''}`}>{b.status}</span>
                {b.meta && ` · ${b.meta}`}
              </>
            )
          }
          trailing={
            STATE_ICON[b.status] && (
              <Tooltip text={b.status}>
                <span className="chat-run" role="img" aria-label={b.status}>
                  <Icon name={STATE_ICON[b.status]} small />
                </span>
              </Tooltip>
            )
          }
          onClick={() => showChat(b.chatId ? { chatId: b.chatId, sessionId: b.sessionId } : { sessionId: b.sessionId })}
          menu={
            <MenuItem
              icon="trash"
              onClick={() => void removeRequest(b.sessionId, '&archive&only', () => reload.current(), notice)()}
            >
              Delete build
            </MenuItem>
          }
        />
      ))}
    </>
  );
}
