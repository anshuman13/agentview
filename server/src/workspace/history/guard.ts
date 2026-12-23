import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { git, writeGit } from './gitExec.js';

// The `Bash(git ...)` deny patterns from the repo's .claude/settings.json and settings.local.json, and the user's .claude/settings.json.
export function denyPatterns(repo: string, home = os.homedir()) {
  const patterns: string[] = [];
  for (const file of [
    path.join(repo, '.claude/settings.json'),
    path.join(repo, '.claude/settings.local.json'),
    path.join(home, '.claude/settings.json'),
  ]) {
    let deny: unknown;
    try {
      deny = JSON.parse(readFileSync(file, 'utf8'))?.permissions?.deny;
    } catch {
      continue;
    }
    if (!Array.isArray(deny)) continue;
    for (const d of deny) {
      const m = typeof d === 'string' && /^Bash\((git\b.*)\)$/.exec(d.trim());
      if (m) patterns.push(m[1]);
    }
  }
  return patterns;
}

// `*` matches anything; a trailing `:*` is Claude Code's prefix form and matches the same way.
export function matches(pattern: string, command: string) {
  const body = pattern.replace(/:\*$/, '*');
  const re = new RegExp(
    `^${body
      .split('*')
      .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*')}$`,
  );
  return re.test(command);
}

export function denied(repo: string, args: string[], home?: string) {
  const command = ['git', ...args].join(' ');
  return denyPatterns(repo, home).find((p) => matches(p, command));
}

export async function refuseDenied(cwd: string, args: string[], home?: string) {
  const root = (await git(cwd, ['rev-parse', '--show-toplevel'])).trim();
  const hit = denied(root, args, home);
  if (hit) throw new Error(`Blocked by the deny rules: ${hit}`);
}

export async function guardedRun(
  cwd: string,
  args: string[],
  home?: string,
  env?: Record<string, string>,
  input?: string,
) {
  await refuseDenied(cwd, args, home);
  return writeGit(cwd, args, env, input);
}

export const guardedGit = async (...sent: Parameters<typeof guardedRun>) => (await guardedRun(...sent)).stdout;
