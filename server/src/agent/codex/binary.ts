import { existsSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exec } from '../../../../shared/node/exec.js';

// The server may run under launchd, whose PATH lacks the node version manager's bin directory.
// biome-ignore lint/style/noProcessEnv: a default, tests pass their own env
export function codexBin(env: NodeJS.ProcessEnv = process.env, home = os.homedir()): string {
  if (env.AGENTVIEW_CODEX) return env.AGENTVIEW_CODEX;
  const nvm = path.join(home, '.nvm', 'versions', 'node');
  const versions = existsSync(nvm) ? readdirSync(nvm).sort().reverse() : [];
  const dirs = [
    ...(env.PATH ?? '').split(path.delimiter),
    ...versions.map((v) => path.join(nvm, v, 'bin')),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ];
  return dirs.map((d) => path.join(d, 'codex')).find((f) => existsSync(f)) ?? 'codex';
}

export const NOT_SIGNED_IN = 'Codex is not signed in: open Settings > Models on the desktop';

// Codex is installed and chats ran on it, so a missing login is a lost one.
export function codexUsed() {
  // biome-ignore lint/style/noProcessEnv: under the temp HOME in tests, which clear CODEX_HOME
  const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  return existsSync(codexBin()) && existsSync(path.join(home, 'sessions'));
}

const TTL = 30_000;
let cached: { at: number; value: Promise<boolean> } | null = null;

export const forgetCodexLogin = () => {
  cached = null;
};

// `codex login status` exits 0 only when a login is stored; the answer is kept briefly since settings read it on each load.
export function codexSignedIn(now = Date.now()): Promise<boolean> {
  if (cached && now - cached.at < TTL) return cached.value;
  const value = exec(codexBin(), ['login', 'status'], { timeout: 10_000 }).then(
    () => true,
    () => false,
  );
  cached = { at: now, value };
  return value;
}
