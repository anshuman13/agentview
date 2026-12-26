import type { BuildNeeds, PendingRequest } from '../protocol.js';
import { MAX_CONTENT } from './webPush.js';

// What a push says besides its text, read by the phone. A view's id is its name: tasks, sessions, mordin or brief.
export type PushExtra = {
  kind: 'needs' | 'finished' | 'failed';
  target?: { type: 'chat' | 'task' | 'meeting' | 'routine' | 'view'; id: string; profile?: string };
  // The run a push reports on. A turn that ended inside an active run has inRun instead: the run reports.
  run?: string;
  inRun?: true;
  sessionId?: string;
  at?: number;
  request?: PendingRequest;
  // What a build asks: POST /api/build/run answers it, with `answer` for the task. check: with `check`, where the first
  // answer runs the command in `line`.
  question?: BuildNeeds & { task: number; check?: true; line?: string };
};

export const view = (id: 'tasks' | 'sessions' | 'mordin' | 'brief') => ({ type: 'view' as const, id });

type PushAction = { type: 'view' | 'http'; label: string; url: string; method?: string };

// ntfy's short form, "http, Done, https://x, method=POST, clear=true; view, Open, https://y", as a list.
export function parseActions(actions: string): PushAction[] {
  return actions.split(/;\s*(?=(?:view|http)\s*,)/).flatMap((part): PushAction[] => {
    const [type, label, url, ...options] = part.split(',').map((s) => s.trim());
    if ((type !== 'view' && type !== 'http') || !label || !/^https?:\/\//.test(url ?? '')) return [];
    const method = options.find((o) => o.startsWith('method='))?.slice('method='.length);
    return [{ type, label, url, ...(type === 'http' && { method: method ?? 'POST' }) }];
  });
}

// The longest start of the text that fits, cut between characters.
function shorten(text: string, fits: (t: string) => boolean) {
  const chars = [...text];
  let low = 0;
  let high = chars.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (fits(`${chars.slice(0, mid).join('')}…`)) low = mid;
    else high = mid - 1;
  }
  return low ? `${chars.slice(0, low).join('')}…` : '';
}

// The JSON the phone decrypts; cases in shared/fixtures/push-payload.json. When it is too long the request is cut to its
// id first and a question to its task, then the text is shortened.
export function pushPayload(
  push: { title: string; text: string; url: string; actions: string; extra?: PushExtra },
  origin: string,
  now: number,
): Buffer {
  const { request, question, ...extra } = push.extra ?? {};
  const make = (text: string, req?: { id: string }, asks?: { task: number }) =>
    Buffer.from(
      JSON.stringify({
        v: 1,
        sent: now,
        origin,
        title: push.title,
        text,
        url: push.url,
        actions: parseActions(push.actions),
        ...extra,
        ...(req && { request: req }),
        ...(asks && { question: asks }),
      }),
    );
  const whole = make(push.text, request, question);
  if (whole.length <= MAX_CONTENT) return whole;
  const id = request && { id: request.id };
  const task = question && { task: question.task, ...(question.check && { check: true }) };
  const cut = make(push.text, id, task);
  if (cut.length <= MAX_CONTENT) return cut;
  return make(
    shorten(push.text, (t) => make(t, id, task).length <= MAX_CONTENT),
    id,
    task,
  );
}
