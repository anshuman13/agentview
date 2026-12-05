import { Suspense, useState } from 'react';
import type { LiveChat } from '../../../../shared/protocol';
import { REVIEW_LOCAL } from '../../ops/Findings';
import { ChatPr } from '../../ops/pulls';
import { AgentsPane, Loading } from '../../app/lazy';
import { Back } from '../../app/touch/back';
import { newChat } from '../../app/newChat';
import { askChat } from '../../chat/chatActions';
import { IconButton, Tooltip } from '../../ui';
import { useLongPress } from '../../ui/longPress';
import { command } from '../../ui/util';
import { RenameInput } from '../RenameInput';
import { renameChat } from '../folders';
import { ChatDetailsMenu } from './ChatDetailsMenu';
import { RailHead } from './RailHead';

/** The title row: chats button, title with rename, folder and PR, new chat and the details menu. Key it by chat so a rename ends on switch. */
export function BriefHead({ title, cwd, live, savedId, phone, running, hasChanges }: {
  title: string; cwd?: string; live?: LiveChat; savedId?: string | null; phone: boolean; running: boolean; hasChanges: boolean;
}) {
  const [renaming, setRenaming] = useState(false);
  const startRename = savedId ? () => setRenaming(true) : undefined;
  const press = useLongPress(startRename);
  return (
    <div className="timeline-head">
      {phone && <IconButton icon="menu" label="Chats" onClick={() => command('view:chats')} />}
      <Tooltip text={cwd ? `${title}\n${cwd}` : title}><span className="tl-name">
        {renaming ? (
          <RenameInput value={title} onSave={(t) => { setRenaming(false); void renameChat(savedId!, t); }} onCancel={() => setRenaming(false)} />
        ) : (
          <b className={startRename ? 'editable' : undefined} onDoubleClick={startRename} onPointerDown={press?.down} onPointerMove={press?.move} onPointerUp={press?.up} onPointerCancel={press?.cancel} onContextMenu={press ? (e) => press.menu(e.nativeEvent) : undefined}>{title}</b>
        )}
        {(cwd || live?.pr) && <small>{cwd?.split('/').pop()}{cwd && live?.pr && ' · '}{live?.pr && <ChatPr n={live.pr} checks={live.prChecks} cwd={cwd ?? ''} className="tl-pr" />}</small>}
      </span></Tooltip>
      <span className="spacer" />
      {phone && <IconButton icon="edit" label="New chat" onClick={() => newChat({ cwd })} />}
      <ChatDetailsMenu icon={phone ? 'kebab-vertical' : undefined} running={running} hasChanges={hasChanges} review={() => askChat(REVIEW_LOCAL)} rename={startRename} />
    </div>
  );
}

/** The agents rail: its head, Back on desktop when an agent is open, and the agents list. */
export function BriefRail({ phone, agentCount, selected, onSelect, onClose, onBack }: {
  phone: boolean; agentCount: number; selected: string | null; onSelect: (id: string | null) => void; onClose: () => void; onBack?: () => void;
}) {
  return (
    <>
      <RailHead onClose={phone ? undefined : onClose} onBack={onBack} />
      {!phone && onBack && <Back close={onBack} />}
      {agentCount > 0 && <Suspense fallback={<Loading />}><AgentsPane stack selected={selected} onSelect={onSelect} /></Suspense>}
    </>
  );
}
