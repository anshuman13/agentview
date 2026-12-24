import path from 'node:path';
import { plural } from '../../../../shared/util.js';
import type { ChatRun, LiveChat } from '../../../../shared/protocol.js';
import { notifyAway, notifyBuildNeeds, notifyBuildWaits, notifyRunEnded } from '../../integrations/notify.js';
import { desktopActive } from '../../presence.js';
import { questionsOf } from '../../session/build/engine/questions.js';
import type { EngineBuild } from '../../session/build/engine/runner.js';
import { STOPPED_BY_YOU } from '../../session/build/runs.js';
import type { AgentSession } from '../../session/session.js';
import { buildOf, requestsOf } from '../engine.js';
import { summaryOf } from '../listing.js';
import { hub, live, viewers } from '../state.js';

// What the builds in the chat itself wait for is in their run or their chat.
function tellTurns(run: ChatRun, chat?: LiveChat) {
  if (run.needsYou || chat?.pending) notifyBuildWaits(run, chat?.ask ?? run.rounds.at(-1)?.line ?? run.why, chat);
}

function tellQuestions(run: ChatRun, b: EngineBuild, open?: AgentSession) {
  const chat = open && summaryOf(open);
  const [first, ...more] = questionsOf(b.build, requestsOf(b.id));
  if (!first) return;
  if (more.length) return notifyBuildWaits(run, `${plural(more.length + 1, 'question')} wait for you`, chat);
  const { needs } = first;
  if (first.kind === 'request') {
    // Answered in the chat, where the phone finds it by its id.
    const request = open?.state.pending.find((r) => r.id === first.request);
    return request && chat
      ? notifyAway({ type: 'pending', request }, () => chat)
      : notifyBuildWaits(run, needs.text, chat);
  }
  if (first.kind !== 'check') return notifyBuildNeeds(run, { task: first.task, ...needs }, chat);
  const check = { check: true as const, ...(first.line && { line: first.line }) };
  notifyBuildNeeds(run, { task: b.build.ask?.task ?? 0, ...needs, ...check }, chat);
}

// One notification per build at its stop time, for all that was held: how it ended, or else what waits for you now.
export function tellHeld(run: ChatRun, failed: boolean) {
  const chat = live.get(run.chatId)?.chat;
  if (run.why === STOPPED_BY_YOU || (chat && viewers(chat))) return;
  const active = desktopActive(hub.desktopAt);
  if (run.state === 'done') return notifyRunEnded(run, path.basename(chat?.cwd ?? run.cwd ?? ''), !active, failed);
  if (active) return;
  const b = run.engine ? buildOf(run.id) : undefined;
  if (b) tellQuestions(run, b, chat);
  else tellTurns(run, chat && summaryOf(chat));
}
