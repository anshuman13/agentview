import { existsSync, readdirSync } from 'node:fs';
import { cp, mkdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import { getSessionInfo } from '@anthropic-ai/claude-agent-sdk';
import type { BinnedSession } from '../../../../../shared/protocol.js';
import { chatTitle, errText } from '../../../../../shared/util.js';
import { newestHits, snippetAround } from '../../transcriptText.js';
import type { MessageHit } from '../../types.js';
import { claudeTranscript } from './chatMentions.js';
import { CLAUDE_DIR } from './history.js';
import { lastMessageTime, messageLine } from './lines.js';

// Claude chats from before 25 December 2026 that were a week in the bin: <id>.jsonl.gz, with the folder of the subagents
// beside it. Opening one puts a copy back where Claude reads it, and the packed one stays until it is restored or deleted.
const DIR = path.join(os.homedir(), '.mekk', 'transcripts');
const EXT = '.jsonl.gz';
const unzip = promisify(gunzip);

type Packed = { id: string; slug: string; file: string; folder: string };

const list = (dir: string) => {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
};

const packedFiles = (): Packed[] =>
  list(DIR)
    .filter((d) => d.isDirectory())
    .flatMap(({ name: slug }) =>
      list(path.join(DIR, slug))
        .filter((f) => f.name.endsWith(EXT))
        .map((f) => {
          const id = f.name.slice(0, -EXT.length);
          return { id, slug, file: path.join(DIR, slug, f.name), folder: path.join(DIR, slug, id) };
        }),
    );

export const packedIds = () => packedFiles().map((p) => p.id);
export const isPacked = (id: string) => packedFiles().some((p) => p.id === id);
export const packedFolders = (id: string) =>
  packedFiles()
    .filter((p) => p.id === id)
    .map((p) => p.folder);

const textOf = async (p: Packed) => (await unzip(await readFile(p.file))).toString('utf8');

// What a packed chat holds, empty for one that is damaged or not packed.
export async function packedText(id: string) {
  const p = packedFiles().find((x) => x.id === id);
  return p ? textOf(p).catch(() => '') : '';
}

type Line = Omit<MessageHit, 'sessionId'> & { low: string };
type Known = { chat: BinnedSession; lines: Line[] };

async function readPacked(p: Packed, at: number): Promise<Known> {
  const chat = { sessionId: p.id, title: 'New chat', cwd: '', lastModified: at, deletedAt: at };
  // A damaged one is listed too, so it can be deleted.
  const text = await textOf(p).catch(() => '');
  const entries = text.split('\n').flatMap((l) => {
    try {
      return l ? [JSON.parse(l)] : [];
    } catch {
      return [];
    }
  });
  const cwd = entries.find((e) => typeof e?.cwd === 'string')?.cwd ?? '';
  const sessionStore = { load: async () => entries, append: async () => undefined };
  const info = await getSessionInfo(p.id, { dir: cwd, sessionStore }).catch(() => undefined);
  const lines = text.split('\n').flatMap((l) => {
    const m = messageLine(l);
    return m ? [{ role: m.role, text: m.text, at: m.at, low: m.text.toLowerCase() }] : [];
  });
  return {
    chat: {
      ...chat,
      cwd,
      lastModified: lastMessageTime(text) ?? at,
      ...(info && { title: info.customTitle ?? chatTitle(info.summary) }),
    },
    lines,
  };
}

// What the packed chats say, kept in memory: a packed file never changes, and reading them all takes seconds.
const known = new Map<string, { sig: string; read: Promise<Known> }>();

async function readAll() {
  const files = packedFiles();
  const all: Known[] = [];
  for (const p of files) {
    const st = await stat(p.file).catch(() => null);
    if (!st) continue;
    const sig = `${st.size}:${st.mtimeMs}`;
    let hit = known.get(p.file);
    if (hit?.sig !== sig) {
      // Whole, since the phone reads no decimals.
      hit = { sig, read: readPacked(p, Math.floor(st.mtimeMs)) };
      known.set(p.file, hit);
    }
    all.push(await hit.read);
  }
  const here = new Set(files.map((p) => p.file));
  for (const file of known.keys()) if (!here.has(file)) known.delete(file);
  return all;
}

export const listPacked = async () => (await readAll()).map((k) => k.chat);

export async function searchPacked(words: string[], max: number): Promise<MessageHit[]> {
  const all = await readAll();
  const low = words.map((w) => w.toLowerCase()).filter(Boolean);
  if (!low.length) return [];
  const hits = all.flatMap(({ chat, lines }) =>
    // One that was opened is found in its copy.
    claudeTranscript(chat.sessionId)
      ? []
      : lines
          .filter((l) => low.every((w) => l.low.includes(w)))
          .map(({ role, text, low: l, at }) => ({
            sessionId: chat.sessionId,
            role,
            text: snippetAround(text, l.indexOf(low[0])),
            at,
          })),
  );
  return newestHits(hits, max);
}

const whyNot = (err: unknown) => {
  const code = (err as NodeJS.ErrnoException).code ?? '';
  if (code === 'ENOSPC') return 'the disk is full';
  return code.startsWith('Z_') ? 'its packed copy is damaged' : errText(err);
};

// Puts a packed chat back where Claude reads it. The packed copy stays, also when this fails.
export async function unpack(id: string) {
  const p = packedFiles().find((x) => x.id === id);
  if (!p || claudeTranscript(id)) return;
  const dir = path.join(CLAUDE_DIR, 'projects', p.slug);
  const tmp = path.join(dir, `${id}.unpacking`);
  const folder = path.join(dir, id);
  try {
    const text = await textOf(p);
    await mkdir(tmp, { recursive: true });
    const file = path.join(tmp, 'chat');
    await writeFile(file, text);
    const at = new Date(lastMessageTime(text) ?? Date.now());
    await utimes(file, at, at);
    if (existsSync(p.folder) && !existsSync(folder)) {
      await cp(p.folder, path.join(tmp, 'folder'), { recursive: true });
      await rename(path.join(tmp, 'folder'), folder);
    }
    // Last, so a chat that has its file is whole.
    await rename(file, path.join(dir, `${id}.jsonl`));
  } catch (err) {
    throw new Error(whyNot(err));
  } finally {
    await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function dropPacked(id: string) {
  for (const p of packedFiles().filter((x) => x.id === id)) {
    await rm(p.folder, { recursive: true, force: true });
    // Last, so a chat that is not all gone still shows in Archived.
    await rm(p.file, { force: true });
  }
}
