import { useEffect, useMemo, useState } from 'react';
import { rootOf, useStore } from '../../app/store';
import { Pending } from '../../chat/cards/Pending';
import { Composer } from '../../chat/Chat';
import { Transcript } from '../../chat/transcript/Transcript';
import { createTurnsBuilder } from '../../chat/transcript/turns';
import { Icon } from '../../ui/Icon';
import { EmptyState, Pressable, Tooltip } from '../../ui';
import { agentBack, agentsOf } from '../agents';
import { agentChipCount, buildHead } from '../runs/runLogic';
import { useChatRun } from '../runs/useChatRun';
import { plural, useTick } from '../../ui/util';
import { useWorkspace } from '../pickers/folders';
import { showChat } from '../openChat';
import { startedFrom } from './startedFrom';
import { HeadState } from './HeadState';
import { useGit } from '../../workspace/changes/gitStatus';
import { briefHasChanges, briefState, briefTitle, doneStepsOf, lastReplyOf } from './briefLogic';
import { BriefHead, BriefRail } from './BriefParts';

export function Brief() {
  const events = useStore((s) => s.events);
  const status = useStore((s) => s.status);
  const running = useStore((s) => s.session.running);
  const stopping = useStore((s) => s.session.stopping);
  const cwd = useStore((s) => s.session.cwd);
  const sessionId = useStore((s) => s.session.id);
  const live = useStore((s) => s.live.find((c) => c.id === s.session.id));
  const readOnly = useStore((s) => s.session.readOnly);
  const savedId = rootOf(live?.sessionId);
  const { saved } = useWorkspace(savedId);
  const from = useMemo(() => startedFrom(saved, savedId), [saved, savedId]);
  const pending = useStore((s) => s.pending);
  const waiting = pending.length > 0;
  const [build] = useState(createTurnsBuilder);
  const { turns, next, lastTool } = useMemo(() => build(events), [build, events]);
  const uncommitted = (useGit().status?.files.length ?? 0) > 0;
  const [agentSel, setAgentSel] = useState<string | null>(null);
  const doneSteps = useMemo(() => doneStepsOf(turns), [turns]);
  const run = useChatRun(sessionId);
  const agentCount = agentChipCount(agentsOf(events).length, live?.agentList?.length ?? 0);
  // The agents and the run's controls live beside the chat.
  const side = agentCount > 0 || Boolean(run);
  // The rail starts closed in every chat and opens only from an agent, tool calls or the agents button in the status line.
  const [railClosed, setRailClosed] = useState(true);
  // An open agent replaces the list in the rail; Back returns to it.
  const agentsBack = agentBack(agentsOf(events), agentSel, () => setAgentSel(null));
  const rail = side && (
    <BriefRail
      agentCount={agentCount}
      selected={agentSel}
      onSelect={setAgentSel}
      onClose={() => setRailClosed(true)}
      onBack={agentsBack}
    />
  );

  useTick(30000);

  useEffect(() => {
    const open = (e: Event) => {
      const id = (e as CustomEvent<unknown>).detail;
      setAgentSel(typeof id === 'string' ? id : null);
      setRailClosed(false);
    };
    window.addEventListener('open-agent', open);
    return () => window.removeEventListener('open-agent', open);
  }, []);
  useEffect(() => {
    setAgentSel(null);
    setRailClosed(true);
  }, [sessionId]);
  const title = briefTitle(live?.title, turns);
  const head = run && buildHead(run);

  return (
    <div className="brief-row">
      <div className="brief">
        <div className="brief-status">
          <BriefHead
            key={sessionId}
            title={title}
            cwd={cwd}
            live={live}
            savedId={savedId}
            running={running}
            hasChanges={briefHasChanges(uncommitted, turns)}
          />
          {from && (
            <Pressable className="tl-from" onClick={() => showChat({ sessionId: from.sessionId })}>
              {from.text}
            </Pressable>
          )}
          <div className="tl-line">
            <HeadState
              state={briefState(waiting, stopping, running)}
              status={status}
              chat={live}
              pending={pending.length}
              lastReply={lastReplyOf(turns)}
              lastTool={lastTool}
              done={doneSteps}
              next={next}
              cwd={cwd ?? ''}
            />
            {head && (
              <Tooltip text={buildHead(run, true) ?? head}>
                <span className="tl-build">{head}</span>
              </Tooltip>
            )}
            {side && railClosed && (
              <Pressable className="tl-agents" onClick={() => setRailClosed(false)}>
                {agentCount > 0 ? plural(agentCount, 'agent') : 'Run'}
                <Icon name="chevron-right" small />
              </Pressable>
            )}
          </div>
          <Transcript />
        </div>
        {waiting && (
          <div className="brief-cards">
            <Pending />
          </div>
        )}
        <div className="brief-input">
          {readOnly ? <EmptyState look="line" title="Folder missing: this chat is read-only" /> : <Composer />}
        </div>
      </div>
      {side && !railClosed && <aside className="brief-rail">{rail}</aside>}
    </div>
  );
}
