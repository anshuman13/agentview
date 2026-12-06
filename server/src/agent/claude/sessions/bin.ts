import os from 'node:os';
import path from 'node:path';
import { deleteSession, getSessionInfo } from '@anthropic-ai/claude-agent-sdk';
import { BIN_MS, type BinnedSession } from '../../../../../shared/protocol.js';
import { cp, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { jsonFile, readJson } from '../../../../../shared/node/json.js';
import { projectDir } from './history.js';
import { claudeTranscript } from './chatMentions.js';
import { forgetThread } from '../../codex/threads.js';
import { codexArchive, isCodexId } from '../../codex/transcripts.js';

const store = jsonFile<BinnedSession[]>(path.join(os.homedir(), '.agentview', 'bin.json'), []);

// Moves the transcript, gzipped, and its subagent folder to ~/.agentview/transcripts/<cwd-slug>/.
export const archiveTranscript = async (id: string) => {
  const file = claudeTranscript(id);
  if (!file) return false;
  const src = path.dirname(file);
  const dest = path.join(os.homedir(), '.agentview', 'transcripts', path.basename(src));
  await mkdir(dest, { recursive: true });
  await writeFile(path.join(dest, `${id}.jsonl.gz`), Bun.gzipSync(await readFile(file)));
  const folder = path.join(src, id);
  if (existsSync(folder)) {
    const to = path.join(dest, id);
    await rename(folder, to).catch(async () => {
      await cp(folder, to, { recursive: true });
      await rm(folder, { recursive: true, force: true });
    });
  }
  await rm(file);
  return true;
};

export const listBin = (now = Date.now()) =>
  store.update(async (list) => {
    const expired = list.filter((b) => now - b.deletedAt > BIN_MS);
    if (!expired.length) return list;
    for (const b of expired) await archiveTranscript(b.sessionId).catch(() => undefined);
    return list.filter((b) => !expired.includes(b));
  });

export const removeSession = async (id: string, purge: boolean, archive = false) => {
  const ours = await forgetThread(id);
  if (ours || isCodexId(id)) await codexArchive(id);
  if (ours) return { purged: true };
  let purged = true;
  await store.update(async (list) => {
    const info = await getSessionInfo(id);
    if (!info) return list.filter((b) => b.sessionId !== id);
    if (purge || (!archive && Date.now() - info.lastModified > BIN_MS)) {
      if (purge) await deleteSession(id, { dir: info.cwd });
      else await archiveTranscript(id);
      return list.filter((b) => b.sessionId !== id);
    }
    purged = false;
    const entry = {
      sessionId: id,
      title: info.summary,
      cwd: info.cwd ?? '',
      lastModified: info.lastModified,
      deletedAt: Date.now(),
    };
    return [...list.filter((b) => b.sessionId !== id), entry];
  });
  return { purged };
};

// The git worktrees the chat's subagents ran in, from their transcripts' meta files.
export const helperWorktrees = async (id: string) => {
  const info = await getSessionInfo(id).catch(() => undefined);
  if (!info?.cwd) return [];
  const dir = path.join(projectDir(info.cwd), id, 'subagents');
  const metas = (await readdir(dir).catch(() => [] as string[])).filter((f) => f.endsWith('.meta.json'));
  const all = await Promise.all(
    metas.map((f) => readJson<{ worktreePath?: string; worktreeBranch?: string } | null>(path.join(dir, f), null)),
  );
  return all.flatMap((m) =>
    m?.worktreePath && m.worktreeBranch ? [{ path: m.worktreePath, branch: m.worktreeBranch }] : [],
  );
};

export const emptyBin = async () => {
  await store.update(async (list) => {
    const failed: BinnedSession[] = [];
    for (const b of list) await deleteSession(b.sessionId, { dir: b.cwd }).catch(() => failed.push(b));
    return failed;
  });
};

export const restoreSession = async (id: string) => {
  await store.update((list) => list.filter((b) => b.sessionId !== id));
};
