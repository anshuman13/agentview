import { NoPermission, sendMail } from '../calendar/mailReply.js';
import { ask, connectedServers } from '../core/claude.js';
import { isProfile, type Profile } from '../core/db.js';
import { logError } from '../core/once.js';
import { type AnswerDeps, Failure } from '../thread/answer.js';
import { changeDraft } from '../thread/changeDraft.js';
import { verifyLimit } from '../../../server/src/agent/claude/accounts.js';
import { body, type HubCtx, type Reply, type Routes, send } from './http.js';

const MAX_BODY = 50_000;

function refuse(res: Reply, name: string, err: unknown, line: string) {
  logError(name, err);
  if (err instanceof Failure) {
    send(res, err instanceof NoPermission ? 403 : 502, { error: err.message, until: err.until });
    return;
  }
  send(res, 502, { error: line, until: null });
}

// The JSON body with a profile and every named text filled in; answers 400 itself when one is missing.
async function filled<K extends string>(c: HubCtx, ...names: K[]) {
  const data = await body<Record<string, unknown>>(c, MAX_BODY);
  if (!data) return null;
  if (isProfile(data.profile) && names.every((n) => typeof data[n] === 'string' && data[n].trim()))
    return data as Record<K, string> & { profile: Profile };
  send(c.res, 400, { error: `Missing profile, ${names.join(' or ')}` });
  return null;
}

export const replyRoutes = (deps: AnswerDeps = { ask, servers: connectedServers, verify: verifyLimit }): Routes => ({
  // Reads what I wrote under an open draft: the changed draft, or that it is a question or a task.
  'POST /draft/change': async (c) => {
    const data = await filled(c, 'id', 'draft', 'text');
    if (!data) return;
    try {
      const r = await changeDraft(c.getDb(), data, deps);
      send(c.res, r ? 200 : 404, r ?? { error: 'No open reply for this task' });
    } catch (err) {
      refuse(c.res, 'draft change', err, 'Mordin could not change this draft.');
    }
  },

  // My tap on Send. It takes the text I saw, never the stored draft, so nothing can send a mail without one.
  'POST /gmail/reply': async (c) => {
    const data = await filled(c, 'id', 'text');
    if (!data) return;
    try {
      const r = await sendMail(c.getDb(), data, deps);
      send(c.res, r ? 200 : 404, r ?? { error: 'No open mail to reply to' });
    } catch (err) {
      refuse(c.res, 'gmail reply', err, 'The reply was not sent.');
    }
  },
});
