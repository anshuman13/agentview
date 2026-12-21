import path from 'node:path';
import { linkBuildToCard } from '../../../shared/board/board.js';
import { hubPush, hubRows } from '../integrations/assistant.js';
import { repoKey } from '../integrations/github.js';
import { log } from '../log.js';
import { rootOf } from '../session/build/subChats.js';

// The builds already linked (first session and spec), so a chat's later session messages ask the hub nothing.
const done = new Set<string>();

export async function linkBuild(cwd: string, spec: string, session: string) {
  const chat = await rootOf(session);
  const key = `${chat} ${spec}`;
  if (done.has(key)) return;
  const repo = repoKey(cwd);
  const rel = path.isAbsolute(spec) ? path.relative(cwd, spec) : spec;
  try {
    const cards = (await hubRows('items')).map((r) => ({
      ...r,
      repo: typeof r.repo === 'string' ? repoKey(r.repo) : r.repo,
    }));
    const changes = linkBuildToCard(cards, { chat, spec: rel, repo });
    if (changes.length)
      await hubPush(
        changes.map(({ card, chats }) => ({
          table: 'items',
          id: card.id,
          profile: card.profile,
          updated_at: Date.now(),
          fields: { chats },
        })),
      );
    done.add(key);
  } catch (e) {
    log('board', `could not link build ${chat} to its card`, e);
  }
}
