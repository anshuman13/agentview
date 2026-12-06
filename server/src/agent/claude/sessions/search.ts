import os from 'node:os';
import path from 'node:path';
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { configDir, loggedInAccounts } from '../accounts.js';
import { listBin } from './bin.js';
import { CLAUDE_DIR } from './history.js';
import { listSessions } from './sessions.js';
import { readSummaries, type Summaries } from '../../summaryStore.js';
import { homeRelative, profileOf } from '../../../settings.js';
import { snippetAround } from '../../transcriptText.js';
import type { MessageHit } from '../../types.js';

export type { MessageHit } from '../../types.js';

function messageText(o: {
  type?: string;
  isMeta?: boolean;
  isCompactSummary?: boolean;
  message?: { content?: unknown };
}) {
  if ((o.type !== 'user' && o.type !== 'assistant') || o.isMeta || o.isCompactSummary) return '';
  const c = o.message?.content;
  if (typeof c === 'string') return c;
  if (!Array.isArray(c)) return '';
  return c
    .filter((b) => b?.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('\n');
}

// A transcript line as its session, role, time and one-line prompt or reply text; null for anything else.
export function messageLine(line: string) {
  let o;
  try {
    o = JSON.parse(line);
  } catch {
    return null;
  }
  const text = messageText(o).replace(/\s+/g, ' ').trim();
  if (!text || text.startsWith('<') || !o.sessionId) return null;
  return {
    sessionId: o.sessionId as string,
    role: o.type as 'user' | 'assistant',
    text,
    at: (o.timestamp ?? '') as string,
  };
}

// One transcript line as a hit when its prompt or reply text holds every word; the text is cut to the part around the first word.
export function lineHit(line: string, words: string[]): MessageHit | null {
  const m = messageLine(line);
  if (!m) return null;
  const low = m.text.toLowerCase();
  if (!words.every((w) => low.includes(w))) return null;
  return { sessionId: m.sessionId, role: m.role, text: snippetAround(m.text, low.indexOf(words[0])), at: m.at };
}

// Prompts and replies across all chats that hold every word of the query, newest first, at most 3 per chat.
export async function searchMessages(query: string, dir = CLAUDE_DIR, max = 50): Promise<MessageHit[]> {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const root = path.join(dir, 'projects');
  const files = (
    await Promise.all(
      (
        await readdir(root).catch(() => [] as string[])
      ).map(async (d) =>
        (
          await readdir(path.join(root, d)).catch(() => [] as string[])
        )
          .filter((f) => f.endsWith('.jsonl'))
          .map((f) => path.join(root, d, f)),
      ),
    )
  ).flat();
  const longest = words.reduce((a, b) => (b.length > a.length ? b : a));
  const hits: MessageHit[] = [];
  for (const f of files) {
    const s = await readFile(f, 'utf8').catch(() => '');
    const re = new RegExp(longest.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    for (let m; (m = re.exec(s)); ) {
      const end = s.indexOf('\n', m.index);
      const hit = lineHit(s.slice(s.lastIndexOf('\n', m.index) + 1, end < 0 ? s.length : end), words);
      if (hit) hits.push(hit);
      if (end < 0) break;
      re.lastIndex = end;
    }
  }
  hits.sort((a, b) => b.at.localeCompare(a.at));
  const per = new Map<string, number>();
  return hits
    .filter((h) => {
      const n = (per.get(h.sessionId) ?? 0) + 1;
      per.set(h.sessionId, n);
      return n <= 3;
    })
    .slice(0, max);
}

type IndexedLine = { text: string; low: string; at: string };
type IndexedChat = { mtime: number; size: number; sessionId: string; cwd: string; first: string; lines: IndexedLine[] };

const index = new Map<string, IndexedChat>();

async function indexFile(file: string, mtime: number, size: number, read: typeof readFile): Promise<IndexedChat> {
  const chat: IndexedChat = { mtime, size, sessionId: path.basename(file, '.jsonl'), cwd: '', first: '', lines: [] };
  let sid = '';
  for (const line of (await read(file, 'utf8')).split('\n')) {
    if (!chat.cwd && line.includes('"cwd"')) {
      try {
        chat.cwd = JSON.parse(line).cwd ?? '';
      } catch {
        /* not a json line */
      }
    }
    const m = messageLine(line);
    if (!m) continue;
    sid ||= m.sessionId;
    if (!chat.first && m.role === 'user') chat.first = m.text;
    chat.lines.push({ text: m.text, low: m.text.toLowerCase(), at: m.at });
  }
  if (sid) chat.sessionId = sid;
  return chat;
}

type ChatSearchDeps = {
  dirs: () => string[];
  binned: () => Promise<string[]>;
  titles: () => Promise<Map<string, string>>;
  summaries: () => Promise<Summaries>;
  read: typeof readFile;
  // Chats of the other transcript stores that hold every word, with their folder and title.
  others: (words: string[]) => Promise<OtherChat[]>;
};

export type OtherChat = { sessionId: string; cwd: string; title: string; hits: MessageHit[] };

const defaultDeps: ChatSearchDeps = {
  dirs: () => [
    CLAUDE_DIR,
    ...loggedInAccounts()
      .map(configDir)
      .filter((d): d is string => !!d),
  ],
  binned: async () => (await listBin()).map((b) => b.sessionId),
  titles: async () => new Map((await listSessions({ limit: 1000 })).map((s) => [s.sessionId, s.summary ?? ''])),
  summaries: readSummaries,
  read: readFile,
  others: async () => [],
};

async function refreshIndex(dirs: string[], read: typeof readFile) {
  const roots = new Set<string>();
  for (const dir of dirs) roots.add(await realpath(path.join(dir, 'projects')).catch(() => ''));
  roots.delete('');
  const seen = new Set<string>();
  for (const root of roots) {
    for (const sub of await readdir(root).catch(() => [] as string[])) {
      for (const f of (await readdir(path.join(root, sub)).catch(() => [] as string[])).filter((n) =>
        n.endsWith('.jsonl'),
      )) {
        const file = path.join(root, sub, f);
        try {
          const key = await realpath(file);
          if (seen.has(key)) continue;
          const st = await stat(file);
          seen.add(key);
          const cur = index.get(key);
          if (!cur || cur.mtime !== st.mtimeMs || cur.size !== st.size)
            index.set(key, await indexFile(file, st.mtimeMs, st.size, read));
        } catch {
          /* unreadable file */
        }
      }
    }
  }
  for (const key of index.keys()) if (!seen.has(key)) index.delete(key);
}

// Past chats of the caller's profile ranked by how many query words they hold, as a text block for the agent.
export async function searchChats(
  query: string,
  cwd: string,
  self: string | null,
  deps: Partial<ChatSearchDeps> = {},
): Promise<string> {
  const d = { ...defaultDeps, ...deps };
  const words = query
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 1);
  if (!words.length) return 'Give at least one word to search for.';
  await refreshIndex(d.dirs(), d.read);
  const [binned, titles, summaries] = await Promise.all([
    d.binned().catch(() => [] as string[]),
    d.titles().catch(() => new Map<string, string>()),
    d.summaries().catch(() => ({}) as Summaries),
  ]);
  const skip = new Set(binned);
  if (self) skip.add(self);
  const profile = profileOf(cwd);
  type Ranked = {
    sessionId: string;
    cwd: string;
    title: string;
    distinct: number;
    lines: number;
    newest: string;
    at: string;
    snippet: string;
  };
  const ranked: Ranked[] = [];
  for (const chat of index.values()) {
    if (skip.has(chat.sessionId) || !chat.cwd || profileOf(chat.cwd) !== profile) continue;
    const all = new Set<string>();
    let lines = 0,
      newest = '',
      best: IndexedLine | null = null,
      bestWords: string[] = [];
    const { text: summary, at: summaryAt } = summaries[chat.sessionId] ?? {};
    for (const l of summary
      ? [...chat.lines, { text: summary, low: summary.toLowerCase(), at: new Date(summaryAt!).toISOString() }]
      : chat.lines) {
      const hit = words.filter((w) => l.low.includes(w));
      if (!hit.length) continue;
      hit.forEach((w) => all.add(w));
      lines++;
      if (l.at > newest) newest = l.at;
      if (!best || hit.length > bestWords.length || (hit.length === bestWords.length && l.at > best.at)) {
        best = l;
        bestWords = hit;
      }
    }
    if (best)
      ranked.push({
        sessionId: chat.sessionId,
        cwd: chat.cwd,
        title: titles.get(chat.sessionId) || chat.first.slice(0, 80),
        distinct: all.size,
        lines,
        newest,
        at: best.at,
        snippet: snippetAround(best.text, best.low.indexOf(bestWords[0])),
      });
  }
  for (const o of await d.others(words).catch(() => [] as OtherChat[])) {
    if (skip.has(o.sessionId) || !o.hits.length || !o.cwd || profileOf(o.cwd) !== profile) continue;
    ranked.push({
      sessionId: o.sessionId,
      cwd: o.cwd,
      title: o.title,
      distinct: words.length,
      lines: o.hits.length,
      newest: o.hits[0].at,
      at: o.hits[0].at,
      snippet: o.hits[0].text,
    });
  }
  ranked.sort((a, b) => b.distinct - a.distinct || b.lines - a.lines || b.newest.localeCompare(a.newest));
  if (!ranked.length) return 'No past chats match.';
  return ranked
    .slice(0, 8)
    .map(
      (r) =>
        `- ${r.title || 'Untitled'} | ${homeRelative(r.cwd)} | ${r.at.slice(0, 10)} | ${r.sessionId}\n  ${r.snippet}`,
    )
    .join('\n');
}
