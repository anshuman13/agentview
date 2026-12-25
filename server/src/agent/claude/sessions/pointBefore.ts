import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { BackPoint } from '../../types.js';
import { projectDir } from './history.js';

type Entry = { uuid?: string; parentUuid?: string | null; type?: string };

// The entry a prompt follows in the transcript. The first message of a chat can follow entries without a message, such as
// what a hook added, and the chat then starts anew.
export async function pointBefore(cwd: string, sessionId: string | undefined, prompt: string): Promise<BackPoint> {
  const text = sessionId
    ? await readFile(path.join(projectDir(cwd), `${sessionId}.jsonl`), 'utf8').catch(() => '')
    : '';
  const byId = new Map<string, Entry>();
  for (const line of text.split('\n')) {
    const entry = parse(line);
    if (entry?.uuid) byId.set(entry.uuid, entry);
  }
  const own = byId.get(prompt);
  if (!own) throw new Error('That message is not saved yet');
  const talked = (id: string | null | undefined): boolean => {
    for (let e = id ? byId.get(id) : undefined; e; e = e.parentUuid ? byId.get(e.parentUuid) : undefined)
      if (e.type === 'user' || e.type === 'assistant') return true;
    return false;
  };
  return { prompt, after: talked(own.parentUuid) ? (own.parentUuid ?? null) : null };
}

function parse(line: string): Entry | null {
  try {
    return line ? JSON.parse(line) : null;
  } catch {
    return null;
  }
}
