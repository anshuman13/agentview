import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { readJsonSync, writeJsonSync } from '../../../../shared/node/json.js';
import type { ChatEvent, SavedSession } from '../../../../shared/protocol.js';
import type { RouterChoice } from '../../../../shared/workspace/openrouter.js';
import { STATE_DIR } from '../../config.js';
import { commitOf } from '../transcriptText.js';
import type { MessageHit, Transcripts } from '../types.js';
import type { Message } from './turn.js';

const dir = path.join(STATE_DIR, 'openrouter-private', 'chats');
const valid = (id: string) => /^[a-f0-9-]{36}$/.test(id);
const file = (id: string) => path.join(dir, `${id}.json`);
type Journal = {
  info: SavedSession;
  choice?: RouterChoice;
  events: ChatEvent[];
  messages: Message[];
  pending?: string;
  review?: boolean;
};

function read(id: string) {
  const chat = valid(id) && readJsonSync<Journal | null>(file(id), null);
  if (!chat || chat.info?.sessionId !== id || !Array.isArray(chat.events) || !Array.isArray(chat.messages))
    throw new Error('Cannot recover OpenRouter journal');
  return chat;
}

export function save(chat: Journal) {
  const id = chat.info.sessionId;
  if (existsSync(file(id))) chat.info.title = read(id).info.title || chat.info.title;
  chat.info.lastModified = Date.now();
  writeJsonSync(file(id), chat);
}

function recover(old: Journal) {
  if (old.pending) {
    const finished = new Set(old.events.flatMap((e) => (e.kind === 'tool_result' ? [e.toolUseId] : [])));
    old.review = old.events.some((e) => e.kind === 'tool_use' && !finished.has(e.id));
    for (const event of old.events) if (event.kind === 'assistant') event.streaming = false;
    old.events.push({
      id: old.pending,
      kind: 'result',
      isError: true,
      at: Date.now(),
      text: old.review
        ? 'Unknown tool outcome. Review workspace changes and use /clear before continuing.'
        : 'Turn interrupted by restart. Check progress before continuing.',
    });
    delete old.pending;
    save(old);
  }
}

export function openJournal(cwd: string, resume?: string, fork = false): Journal {
  const old = resume ? read(resume) : undefined;
  if (old && old.info.cwd !== cwd) throw new Error('OpenRouter workspace mismatch');
  if (old?.pending && fork) throw new Error('Wait for the turn to finish before forking');
  if (old) recover(old);
  if (old && !fork) return old;
  if (old?.review) throw new Error('Review unknown tool outcome before forking');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const chat: Journal = {
    info: {
      sessionId: crypto.randomUUID(),
      cwd,
      provider: 'openrouter',
      gitBranch: null,
      title: '',
      createdAt: Date.now(),
      lastModified: Date.now(),
    },
    choice: old?.choice,
    events: old?.events ?? [],
    messages: old?.messages ?? [],
  };
  save(chat);
  return chat;
}

function journals() {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => n.endsWith('.json'))
    .flatMap((n) => {
      try {
        return [read(n.slice(0, -5))];
      } catch {
        return [];
      }
    });
}

export const transcripts: Transcripts = {
  path: (id) => (valid(id) && existsSync(file(id)) ? file(id) : null),
  list: async () =>
    journals()
      .map((c) => c.info)
      .sort((a, b) => b.lastModified - a.lastModified),
  read: async (id) => read(id).events,
  output: async (id, toolUseId) => {
    const own = transcripts.path(id) ? read(id).events : [];
    const result = own.find((e) => e.kind === 'tool_result' && e.toolUseId === toolUseId);
    return result?.kind === 'tool_result' ? result.text : null;
  },
  info: async (id) => (transcripts.path(id) ? read(id).info : null),
  rename: async (id, title) => {
    if (!transcripts.path(id)) return false;
    const chat = read(id);
    chat.info.title = title;
    writeJsonSync(file(id), chat);
    return true;
  },
  remove: async (id) => {
    if (valid(id)) rmSync(file(id), { force: true });
  },
  tail: async (id) =>
    read(id)
      .events.flatMap((e) => ('text' in e ? [e.text] : []))
      .join('\n')
      .slice(-16000),
  firstCommit: async (id) => {
    for (const e of read(id).events)
      if (e.kind === 'tool_result' && !e.isError) {
        const commit = commitOf(e.text);
        if (commit) return commit;
      }
    return null;
  },
  search: async (words, max) => {
    const hits: MessageHit[] = [];
    for (const { events, info } of journals())
      for (const e of events)
        if (
          (e.kind === 'user' || e.kind === 'assistant') &&
          words.every((w) => e.text.toLowerCase().includes(w.toLowerCase()))
        )
          hits.push({ sessionId: info.sessionId, role: e.kind, text: e.text, at: new Date(e.at).toISOString() });
    return hits.sort((a, b) => b.at.localeCompare(a.at)).slice(0, max);
  },
};
