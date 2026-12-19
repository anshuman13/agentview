import { Suspense, useState } from 'react';
import type { LiveChat } from '../../../../shared/protocol';
import { REVIEW_LOCAL } from '../../ops/Findings';
import { ChatPr, prText, usePullRequests } from '../../ops/pulls';
import { AgentsPane, Loading } from '../../app/lazy';
import { askChat } from '../../chat/chatActions';
import { IconButton, PageHeader, Tooltip } from '../../ui';
import { RenameInput } from '../RenameInput';
import { renameChat } from '../pickers/folders';
import { ChatDetailsMenu } from './ChatDetailsMenu';
import { RailHead } from './RailHead';

/** The title row: chats button, title with rename, folder and PR, new chat and the details menu. Key it by chat so a rename ends on switch. */
export function BriefHead({
  title,
  cwd,
  live,
  savedId,
  running,
  hasChanges,
  back,
}: {
  back?: { label: string; go: () => void };
  title: string;
  cwd?: string;
  live?: LiveChat;
  savedId?: string | null;
  running: boolean;
  hasChanges: boolean;
}) {
  const [renaming, setRenaming] = useState(false);
  const startRename = savedId ? () => setRenaming(true) : undefined;
  const pr = usePullRequests(cwd ?? '').find((p) => p.number === live?.pr);
  const tip = [title, cwd, pr && prText(pr.number, pr)].filter(Boolean).join('\n');
  return (
    <PageHeader className="tl-bar" lead={back && <IconButton icon="arrow-left" label={back.label} onClick={back.go} />}>
      <Tooltip text={tip}>
        <span className="tl-name">
          {renaming ? (
            <RenameInput
              value={title}
              onSave={(t) => {
                setRenaming(false);
                void renameChat(savedId!, t);
              }}
              onCancel={() => setRenaming(false)}
            />
          ) : (
            <b className={startRename ? 'editable' : undefined} onDoubleClick={startRename}>
              {title}
            </b>
          )}
          {(cwd || live?.pr) && (
            <small>
              {cwd?.split('/').pop()}
              {cwd && live?.pr && ' · '}
              {live?.pr && <ChatPr n={live.pr} checks={live.prChecks} cwd={cwd ?? ''} className="tl-pr" short />}
            </small>
          )}
        </span>
      </Tooltip>
      <span className="spacer" />
      <ChatDetailsMenu
        running={running}
        hasChanges={hasChanges}
        review={() => askChat(REVIEW_LOCAL)}
        rename={startRename}
      />
    </PageHeader>
  );
}

/** The agents rail: its head with Back when an agent is open, and the agents list. */
export function BriefRail({
  agentCount,
  selected,
  onSelect,
  onClose,
  onBack,
}: {
  agentCount: number;
  selected: string | null;
  onSelect: (id: string | null) => void;
  onClose: () => void;
  onBack?: () => void;
}) {
  return (
    <>
      <RailHead onClose={onClose} onBack={onBack} />
      {agentCount > 0 && (
        <Suspense fallback={<Loading />}>
          <AgentsPane stack selected={selected} onSelect={onSelect} />
        </Suspense>
      )}
    </>
  );
}
