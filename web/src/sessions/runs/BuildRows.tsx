import { Fragment, useEffect, useRef, useState } from 'react';
import type { SpawnedBuild } from '../../../../shared/protocol';
import { buildState, foldedState, rowAge, rowFact } from '../../../../shared/chat/sessionRow';
import { ListRow, MenuItem, StateIcon } from '../../ui';
import { fetchSpawnedBuilds } from '../../chat/chatApi';
import { showChat } from '../openChat';
import { since } from '../pickers/folders';
import { Icon } from '../../ui/Icon';
import { providerIcon, providerLabel, shortModel } from '../../../../shared/workspace/providers';
import type { BuildsState } from '../pickers/folders';

export type ChatBuilds = {
  builds: SpawnedBuild[];
  state: ReturnType<typeof foldedState>;
  reload: () => void;
};

// The age at the end of a Sessions row in the muted mono style: "now", "49m", "3h".
export const RowAge = ({ t }: { t: number }) => <span className="row-age">{rowAge(t, Date.now())}</span>;

// Every build a chat started (oldest first) and the one state icon they fold into on the chat row.
export function useChatBuilds(sessionId: string | undefined, members: string[] | undefined, live: BuildsState) {
  const [builds, setBuilds] = useState<SpawnedBuild[]>([]);
  const has = !!sessionId && (!!members?.length || !!live);
  const reload = useRef(() => {});
  useEffect(() => {
    if (!has) return setBuilds([]);
    let on = true;
    const load = () =>
      fetchSpawnedBuilds(sessionId)
        .then((b) => {
          if (on) setBuilds(b);
        })
        .catch(() => {});
    reload.current = load;
    load();
    const every = setInterval(load, 30_000);
    return () => {
      on = false;
      clearInterval(every);
    };
  }, [has, sessionId, live, members?.length]);
  const shown = has ? builds : [];
  return {
    builds: shown,
    state: foldedState(shown.map((b) => b.state)),
    reload: () => reload.current(),
  };
}

// The builds under an open chat row: a state icon, the provider icon, the title, while running "3 of 18", then the
// model while its chat is open and the age; a tap opens the build.
export function BuildRows({
  builds,
  reload,
  onDelete,
}: ChatBuilds & {
  onDelete: (id: string, title: string, done: () => void) => void;
}) {
  return (
    <>
      {builds.map((b) => (
        <Fragment key={b.sessionId}>
          <ListRow
            size="nav"
            indent={2}
            className="chat-row chat-build"
            data-chat-row
            icon={<StateIcon state={buildState(b.state)} />}
            label={
              <>
                <Icon name={providerIcon(b.provider)} small />
                {b.title || 'Build'}
              </>
            }
            description={rowFact({ kind: 'build', state: b.state, done: b.done, total: b.total }, since) || undefined}
            trailing={
              <>
                {b.model && <span className="row-age">{shortModel(b.model)}</span>}
                {b.lastActive ? <RowAge t={b.lastActive} /> : null}
              </>
            }
            tip={[b.title || 'Build', providerLabel(b.provider), b.round].filter(Boolean).join('\n')}
            onClick={() =>
              showChat(b.chatId ? { chatId: b.chatId, sessionId: b.sessionId } : { sessionId: b.sessionId })
            }
            menu={
              <MenuItem icon="trash" onClick={() => onDelete(b.sessionId, b.title || 'Build', reload)}>
                Delete build
              </MenuItem>
            }
          />
          {b.continuations?.map((c) => (
            <ListRow
              key={c.sessionId}
              size="nav"
              indent={2}
              className="chat-row"
              data-chat-row
              icon={<StateIcon state={null} />}
              label={c.title}
              trailing={<RowAge t={c.lastActive} />}
              tip={c.title}
              onClick={() => showChat({ sessionId: c.sessionId })}
            />
          ))}
        </Fragment>
      ))}
    </>
  );
}
