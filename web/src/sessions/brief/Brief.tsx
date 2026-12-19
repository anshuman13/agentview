import { useEffect, useMemo, useState } from 'react';
import { rootOf, send, useStore } from '../../app/store';
import { APPROVE } from '../../../../shared/build/build';
import type { ChatRun } from '../../../../shared/protocol';
import { Pending } from '../../chat/cards/Pending';
import { Composer } from '../../chat/Chat';
import { Transcript } from '../../chat/transcript/Transcript';
import { createTurnsBuilder } from '../../chat/transcript/turns';
import { Icon } from '../../ui/Icon';
import { Button, EmptyState, Pressable } from '../../ui';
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
import { SpecButton, specPath } from '../../app/openSpec';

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
  const from = useMemo(() => startedFrom(saved, savedId, live?.spawnedBy), [saved, savedId, live?.spawnedBy]);
  const pending = useStore((s) => s.pending);
  const waiting = pending.length > 0;
  const [build] = useState(createTurnsBuilder);
  const { turns, next, lastTool } = useMemo(() => build(events), [build, events]);
  const uncommitted = (useGit().status?.files.length ?? 0) > 0;
  const [agentSel, setAgentSel] = useState<string | null>(null);
  const doneSteps = useMemo(() => doneStepsOf(turns), [turns]);
  const run = useChatRun(sessionId);
  const agentCount = agentChipCount(agentsOf(events, live?.agentList).length, live?.agentList?.length ?? 0);
  // The agents and the run's controls live beside the chat.
  const side = agentCount > 0 || Boolean(run);
  // The rail starts closed in every chat and opens only from an agent, tool calls or the agents button in the status line.
  const [railClosed, setRailClosed] = useState(true);
  // An open agent replaces the list in the rail; Back returns to it.
  const agentsBack = agentBack(agentsOf(events, live?.agentList), agentSel, () => setAgentSel(null));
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
            back={from ? { label: from.text, go: () => showChat({ sessionId: from.sessionId }) } : undefined}
          />
          {from && (
            <Pressable className="tl-from" onClick={() => showChat({ sessionId: from.sessionId })}>
              <Icon name="arrow-left" small />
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
              build={run && (buildHead(run, true) ?? buildHead(run))}
            />
            {run && <BuildActions run={run} cwd={cwd} />}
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
      {side && !railClosed && (
        <aside
          className="brief-rail"
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return;
            e.stopPropagation();
            if (agentsBack) agentsBack();
            else setRailClosed(true);
          }}
        >
          {rail}
        </aside>
      )}
    </div>
  );
}

// Open spec on a build chat, and Build all while it waits for approval of its spec or Resume on a paused or blocked one.
function BuildActions({ run, cwd }: { run: ChatRun; cwd: string | null | undefined }) {
  if (run.kind !== 'build') return null;
  return (
    <>
      {run.spec && <SpecButton path={specPath(run.spec, run.cwd ?? cwd ?? '')} />}
      {run.state === 'paused' && (
        <Button small onClick={() => send({ type: 'run', run: run.id, op: 'resume' })}>
          {run.why === APPROVE ? 'Build all' : 'Resume'}
        </Button>
      )}
    </>
  );
}
