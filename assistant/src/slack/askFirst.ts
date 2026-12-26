import type { Database } from 'bun:sqlite';
import { applyChanges } from '../core/sync.js';
import { type AskFirst, askFirstOf } from './truth.js';
import { postQuestion } from './post.js';
import { PROFILE, type Solution } from './slackSave.js';

export type Asked = { status: 'asked'; at: number; draft: string };

export class NotAsked extends Error {}

function solutionsAfter(json: string | null, first: AskFirst) {
  if (!json) return null;
  const list = JSON.parse(json) as Solution[];
  return JSON.stringify(list.map((s) => ({ ...s, draft: s.draft.replace(first.will, first.did) })));
}

// My tap on "Ask Alan first": sends the question, and only then the reply says that I asked. text is the draft as the
// phone shows it, which may not have synced yet. Null when there is no such question.
export async function askFirst(
  db: Database,
  id: string,
  text?: string,
  post = postQuestion,
  now = Date.now,
): Promise<Asked | null> {
  const found = askFirstOf(db, PROFILE, id);
  if (!found) return null;
  const { first } = found;
  const draft = (text ?? found.row.draft ?? '').trim();
  // Asked already, such as by a second tap whose first answer got lost.
  if (first.at) return { status: 'asked', at: first.at, draft: found.row.draft ?? '' };
  if (!draft.includes(first.will)) throw new NotAsked(`The reply no longer says "${first.will}", so nothing was sent.`);
  await post(first.id, first.question);
  const at = now();
  // Read again: the reply may have been sent or closed while the question went out.
  const after = askFirstOf(db, PROFILE, id);
  const next = draft.replace(first.will, first.did);
  if (after)
    applyChanges(db, [
      {
        table: 'items',
        id,
        profile: PROFILE,
        updated_at: Math.max(at, after.row.updated_at + 1),
        fields: {
          draft: next,
          solutions: solutionsAfter(after.row.solutions, first),
          ask_first: JSON.stringify({ ...first, at }),
        },
      },
    ]);
  return { status: 'asked', at, draft: next };
}
