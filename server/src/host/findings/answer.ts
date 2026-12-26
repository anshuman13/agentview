import {
  dismissFinding,
  findingKey,
  fixingFindings,
  fixPrompt,
  getFindings,
  restoreFinding,
  type Reviewer,
} from '../../session/build/findings.js';
import type { AgentSession } from '../../session/session.js';
import { command } from '../commands.js';

export type FindingAnswer = 'leave' | 'back' | 'fix';

async function fix(chat: AgentSession, by: Reviewer, target: string, key?: string) {
  const { running, readOnly } = chat.state.session;
  if (chat.archived || readOnly) throw new Error('This chat can only be read');
  const open = (await getFindings(chat.cwd, target))?.findings ?? [];
  const some = key ? open.filter((f) => findingKey(f) === key) : open;
  if (!some.length) throw new Error('This finding is no longer in the list');
  const review = await fixingFindings(chat.cwd, target, some.map(findingKey), by);
  await command(chat, { type: running ? 'queue' : 'prompt', text: fixPrompt(some) });
  return review;
}

// Leaves a finding, takes that back, or tells the chat to fix it. Without a key it fixes all that wait. Everyone who has
// the chat open gets the new list.
export async function answerFinding(chat: AgentSession, action: FindingAnswer, target: string, key?: string) {
  const by = { id: chat.id, sessionId: chat.state.session.sessionId };
  const change = action === 'leave' ? dismissFinding : restoreFinding;
  const review = await (action === 'fix' ? fix(chat, by, target, key) : change(chat.cwd, target, key ?? '', by));
  if (review) chat.emit({ type: 'findings', review });
  return review;
}
