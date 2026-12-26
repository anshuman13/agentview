import path from 'node:path';
import { commentsText, unsentWait } from '../../../../shared/build/comments.js';
import type { ClientMessage, SpecComment } from '../../../../shared/protocol.js';
import { onDisk } from '../../workspace/mekk.js';
import type { AgentSession } from '../session.js';
import type { Runs } from './runs.js';

const MAX_COMMENTS = 200;
const MAX_TEXT = 20_000;

const cut = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, MAX_TEXT) : '');

const asComments = (list: unknown): SpecComment[] =>
  (Array.isArray(list) ? list : [])
    .slice(0, MAX_COMMENTS)
    .map((c) => ({ about: cut(c?.about), text: cut(c?.text) }))
    .filter((c) => c.about && c.text);

// Keeps your unsent comments on the spec of a build, and sends them to its chat as one message.
export async function specComments(chat: AgentSession, msg: Extract<ClientMessage, { type: 'comments' }>) {
  const { runs } = chat;
  const run = runs.get(String(msg.run));
  if (chat.state.session.readOnly) throw new Error('This chat is read-only');
  if (!run?.spec || run.chatId !== chat.id || run.state === 'done') throw new Error('This build has ended');
  if (msg.comments) runs.update(run.id, { comments: asComments(msg.comments) });
  const { comments = [] } = run;
  if (!msg.send || !comments.length) return;
  // Taken first, so a second press sends nothing.
  runs.update(run.id, { comments: [] });
  try {
    await chat.queueNext(commentsText(comments, run.spec));
  } catch (err) {
    runs.update(run.id, { comments });
    throw err;
  }
}

// Why no build of this spec may start: an open build waits with comments on it that are not sent.
export function unsentOn(runs: Runs, cwd: string, spec: string) {
  const file = onDisk(path.resolve(cwd, spec));
  const run = runs
    .list()
    .find(
      (r) => r.state !== 'done' && r.comments?.length && r.spec && onDisk(path.resolve(r.cwd ?? cwd, r.spec)) === file,
    );
  return unsentWait(run?.comments?.length ?? 0);
}
