import { useEffect, useState } from 'react';
import type { SpawnedBuild } from '../../../../../shared/protocol';
import { send, useStore } from '../../../app/store';
import { Button, ListRow } from '../../../ui';
import { showChat } from '../../../sessions/openChat';
import { fetchSpawnedBuilds } from '../../chatApi';
import { buildCard } from './buildCardLogic';
import { SpecButton } from '../../../app/openSpec';
import { BUILD_TOOL, str, type ToolResult, type ToolUse } from '../rows/steps';

// A build the agent started with start_build: its spec, state, task and last round, Open spec and Open for the build chat.
export function BuildCard({ use, result }: { use: ToolUse; result?: ToolResult }) {
  const sessionId = useStore((s) => s.session.sessionId);
  const index = useStore((s) =>
    s.events.filter((e) => e.kind === 'tool_use' && e.name === BUILD_TOOL).findIndex((e) => e.id === use.id),
  );
  const tick = useStore((s) => s.events.length);
  const [builds, setBuilds] = useState<SpawnedBuild[]>([]);
  const card = buildCard(
    { spec: str(use.input.spec) || undefined, request: str(use.input.request) || undefined },
    result?.text,
    Math.max(index, 0),
    builds,
  );
  const active = card.status !== 'Done' && card.status !== 'Stopped';

  // biome-ignore lint/correctness/useExhaustiveDependencies: tick is the trigger for a reload
  useEffect(() => {
    if (!sessionId) return;
    let live = true;
    const load = () =>
      fetchSpawnedBuilds(sessionId)
        .then((b) => {
          if (live) setBuilds(b);
        })
        .catch(() => {
          // The last list stays; the next poll asks again.
        });
    const soon = setTimeout(load, 500);
    const every = active ? setInterval(load, 30_000) : undefined;
    return () => {
      live = false;
      clearTimeout(soon);
      clearInterval(every);
    };
  }, [sessionId, tick, active]);

  const open = card.open;
  const go = open ? () => showChat('chat' in open ? { chatId: open.chat } : { sessionId: open.session }) : undefined;
  const resume = card.resume;
  const [sent, setSent] = useState<string | null>(null);
  const meta = [card.status, card.tasks, card.round].filter(Boolean).join(' · ');
  return (
    <div className="tr-build tr-act">
      <ListRow
        role={go ? 'button' : 'group'}
        tabIndex={go ? 0 : -1}
        aria-selected={undefined}
        icon="tools"
        label={card.title ? `Build: ${card.title}` : 'Build'}
        description={meta}
        trailing={
          <>
            {resume && sent !== `${resume.run}:${card.status}` && (
              <Button
                small
                tabIndex={-1}
                onClick={(e) => {
                  e.stopPropagation();
                  send({ type: 'run', run: resume.run, op: 'resume' }, resume.chat);
                  setSent(`${resume.run}:${card.status}`);
                }}
              >
                {resume.label}
              </Button>
            )}
            {card.spec && <SpecButton path={card.spec} inRow />}
            {go && (
              <Button
                variant="ghost"
                small
                tabIndex={-1}
                onClick={(e) => {
                  e.stopPropagation();
                  go();
                }}
              >
                Open
              </Button>
            )}
          </>
        }
        onClick={go}
      />
    </div>
  );
}
