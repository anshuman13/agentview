import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll } from 'bun:test';
import { gitEnv } from '../../../../testing.js';
import { historyRoute } from './route.js';

const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

// A temp folder removed after the file's tests.
export function tempDir() {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'agentview-graph-')));
  roots.push(dir);
  return dir;
}

// A temp repo on main whose commits are a minute apart; `sh` runs git as the given author.
export function tempRepo(dir = tempDir(), init = ['init', '-q', '-b', 'main']) {
  let tick = 1_700_000_000;
  const sh = (args: string[], who = 't <t@t>') => {
    const [name, email] = who.replace('>', '').split(' <');
    tick += 60;
    const at = `${tick} +0000`;
    return execFileSync('git', args, {
      cwd: dir,
      stdio: 'pipe',
      env: {
        ...gitEnv(),
        GIT_AUTHOR_NAME: name,
        GIT_AUTHOR_EMAIL: email,
        GIT_COMMITTER_NAME: name,
        GIT_COMMITTER_EMAIL: email,
        GIT_AUTHOR_DATE: at,
        GIT_COMMITTER_DATE: at,
      },
    })
      .toString()
      .trim();
  };
  sh(init);
  return { dir, sh };
}

export const route = <T>(dir: string, r: string, q: Record<string, string> | string[][] = {}) =>
  historyRoute(dir, r, new URLSearchParams(q), null) as Promise<T>;

export const post = <T = { ok: true }>(dir: string, r: string, body: Record<string, unknown>) =>
  historyRoute(dir, r, new URLSearchParams(), body) as Promise<T>;

// A bare origin with main (init, two); a clone `me` tracking it, and a second clone `other` that pushes ahead.
export function remoteSetup() {
  const bare = tempRepo(tempDir(), ['init', '-q', '--bare', '-b', 'main']);
  const me = tempRepo(tempDir(), ['clone', '-q', bare.dir, '.']);
  writeFileSync(path.join(me.dir, 'a.txt'), 'one\n');
  me.sh(['add', '.']);
  me.sh(['commit', '-q', '-m', 'init']);
  me.sh(['push', '-q', '-u', 'origin', 'main']);
  const other = tempRepo(tempDir(), ['clone', '-q', bare.dir, '.']);
  return { bare, me, other };
}

export const write = (dir: string, file: string, text: string) => writeFileSync(path.join(dir, file), text);
