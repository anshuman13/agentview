import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, vi } from 'bun:test';
import * as execModule from '../../../shared/node/exec.js';
import type { ChatRun } from '../../../shared/protocol.js';
import { gitEnv } from '../../../testing.js';

// biome-ignore lint/style/noProcessEnv: a test helper: a git identity for the temp repos
Object.assign(process.env, {
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@t',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@t',
});

export const sh = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe', env: gitEnv() }).toString();

// Runs a test file as on a Mac without Paseo or any command but git, so it never starts the real ones. Call it at the
// top of the file. `gh` answers the GitHub CLI's calls; without it that is missing too.
export function withoutPaseo(gh?: () => string) {
  const real = { ...execModule };
  vi.mock('../../../shared/node/exec.js', () => ({
    ...real,
    exec: async (...args: Parameters<typeof real.exec>) => {
      if (args[0] === 'git') return real.exec(...args);
      if (args[0] === 'gh' && gh) return { stdout: gh(), stderr: '' };
      throw Object.assign(new Error(`Executable not found in $PATH: "${args[0]}"`), { code: 'ENOENT' });
    },
  }));
  // Bun keeps a module mock for every later test file, so the real module goes back after this one.
  afterAll(() => {
    vi.mock('../../../shared/node/exec.js', () => real);
  });
}

export function jobRepo() {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'review-')));
  const repo = path.join(root, 'repo');
  const dir = path.join(root, 'wt');
  const branch = 'jobs/test-1';
  execFileSync('git', ['init', '-q', '-b', 'main', repo], { env: gitEnv() });
  sh(repo, 'commit', '-q', '--allow-empty', '-m', 'init');
  sh(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  sh(repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  sh(repo, 'worktree', 'add', '-q', '-b', branch, dir, 'origin/main');
  const run: ChatRun = {
    id: 'r1',
    kind: 'job',
    sessionId: 's1',
    chatId: 'c1',
    title: 'Fix the test',
    what: 'w',
    startedAt: 0,
    endedAt: null,
    state: 'paused',
    why: 'Ready for review',
    round: 0,
    max: 0,
    nextAt: null,
    rounds: [],
    needsYou: true,
    repo,
    worktree: dir,
    branch,
    paseo: false,
    review: 'pending',
  };
  return { root, repo, dir, branch, run };
}
