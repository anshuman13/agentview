import { rm } from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { jsonFile } from '../../../../../shared/node/json.js';
import { configDirs, forgetAccount } from '../accounts.js';
import { saveAddedDirs } from '../addedDirs.js';
import { CLAUDE_DIR } from './history.js';
import { dropPacked } from './packed.js';

const wipe = (file: string) => rm(file, { recursive: true, force: true });
const names = (dir: string) => (existsSync(dir) ? readdirSync(dir) : []);

type Index = { entries?: { sessionId?: string }[] };

// Claude Code lists the chats of some projects in a file with their first prompts.
async function dropIndexed(project: string, id: string) {
  const file = path.join(project, 'sessions-index.json');
  if (!existsSync(file)) return;
  await jsonFile<Index>(file, {}).update((index) =>
    index.entries?.some((e) => e.sessionId === id)
      ? { ...index, entries: index.entries.filter((e) => e.sessionId !== id) }
      : index,
  );
}

// Everything Claude Code keeps for a chat, in the folder of each account, and Mekk's packed copy.
export async function removeClaude(id: string) {
  if (!/^[\w-]{8,}$/.test(id)) return;
  for (const dir of [CLAUDE_DIR, ...configDirs()]) {
    const projects = path.join(dir, 'projects');
    for (const name of names(projects)) {
      const project = path.join(projects, name);
      await wipe(path.join(project, id));
      await dropIndexed(project, id);
      await wipe(path.join(project, `${id}.jsonl`));
    }
    for (const name of ['file-history', 'session-env', 'tasks']) await wipe(path.join(dir, name, id));
    for (const f of names(path.join(dir, 'todos')).filter((n) => n.startsWith(id)))
      await wipe(path.join(dir, 'todos', f));
    await wipe(path.join(dir, 'debug', `${id}.txt`));
  }
  await dropPacked(id);
  await saveAddedDirs(id, []);
  forgetAccount(id);
}
