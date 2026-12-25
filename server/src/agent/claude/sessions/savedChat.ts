import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { ChatEvent } from '../../../../../shared/protocol.js';
import { claudeTranscript, roots } from './chatMentions.js';
import { sessionMessages, subagentMessages, workflowAgents } from './history.js';
import { wholeResult } from './output.js';
import { historyFrom, toolResultText } from './transcript.js';
import { commitOf, type Commit } from '../../transcriptText.js';

async function entries(id: string) {
  const file = claudeTranscript(id);
  if (!file) return null;
  const text = await readFile(file, 'utf8').catch(() => null);
  if (text === null) return null;
  return text.split('\n').flatMap((l) => {
    try {
      return l ? [JSON.parse(l)] : [];
    } catch {
      return [];
    }
  });
}

export async function savedEvents(id: string): Promise<ChatEvent[] | null> {
  const raw = await entries(id);
  if (!raw) return null;
  const cwd = raw.find((e) => typeof e?.cwd === 'string')?.cwd ?? '';
  const [msgs, sub, wf] = await Promise.all([
    sessionMessages(id, cwd, raw),
    subagentMessages(cwd, id),
    workflowAgents(cwd, id),
  ]);
  return historyFrom(msgs, sub.subs, wf.runs).events;
}

// The text of a step's result in a transcript, null when it holds none.
export function resultIn(text: string, toolUseId: string): string | null {
  for (const line of text.split('\n')) {
    if (!line.includes(toolUseId) || !line.includes('tool_result')) continue;
    try {
      const content = JSON.parse(line)?.message?.content;
      const own = Array.isArray(content) && content.find((b) => b?.tool_use_id === toolUseId);
      if (own) return toolResultText(own);
    } catch {
      // A torn or partial line is skipped.
    }
  }
  return null;
}

// The whole output of a step of the chat or of one of its agents, null when it is gone.
export async function savedOutput(id: string, toolUseId: string, projects = roots()): Promise<string | null> {
  const file = claudeTranscript(id, projects);
  if (!file) return null;
  const folder = path.join(file.slice(0, -'.jsonl'.length), 'subagents');
  const agents = await readdir(folder, { recursive: true }).catch(() => [] as string[]);
  for (const f of [file, ...agents.filter((a) => a.endsWith('.jsonl')).map((a) => path.join(folder, a))]) {
    const text = resultIn(await readFile(f, 'utf8').catch(() => ''), toolUseId);
    if (text !== null) return wholeResult(text, projects);
  }
  return null;
}

const commits = new Map<string, { sig: string; commit: Commit | null }>();

export async function firstCommit(id: string) {
  const file = claudeTranscript(id);
  const sig = file
    ? await stat(file).then(
        (s) => `${s.size}:${s.mtimeMs}`,
        () => '',
      )
    : '';
  if (!sig) return null;
  const hit = commits.get(id);
  if (hit?.sig === sig) return hit.commit;
  const commit = commitIn((await entries(id)) ?? []);
  commits.set(id, { sig, commit });
  return commit;
}

export function commitIn(raw: any[]): Commit | null {
  const commits = new Set<string>();
  for (const e of raw) {
    if (!Array.isArray(e?.message?.content)) continue;
    for (const b of e.message.content) {
      if (
        e.type === 'assistant' &&
        b?.type === 'tool_use' &&
        /\bgit\b[^\n]*\bcommit\b/.test(String(b.input?.command ?? ''))
      )
        commits.add(b.id);
      if (e.type !== 'user' || b?.type !== 'tool_result' || !commits.has(b.tool_use_id) || b.is_error) continue;
      const c = commitOf(toolResultText(b));
      if (c) return c;
    }
  }
  return null;
}
