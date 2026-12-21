// Mirrors Android CommandLabel.kt, checked by shared/fixtures/step-label.json.
const SETUP = new Set(['cd', 'export', 'set', 'source', '.', 'true', 'sleep']);

const GIT: Record<string, [string, string]> = {
  status: ['Checked', 'git status'],
  diff: ['Looked at', 'the changes'],
  log: ['Looked at', 'the git history'],
  show: ['Looked at', 'a commit'],
  add: ['Staged', 'changes'],
  commit: ['Committed', 'changes'],
  push: ['Pushed', 'to the remote'],
  pull: ['Pulled', 'from the remote'],
  fetch: ['Fetched', 'from the remote'],
  checkout: ['Switched', 'branch'],
  switch: ['Switched', 'branch'],
  branch: ['Listed', 'branches'],
  stash: ['Stashed', 'changes'],
  rebase: ['Rebased', 'the branch'],
  worktree: ['Managed', 'worktrees'],
};

const READERS = new Set(['cat', 'head', 'tail', 'less', 'sed', 'wc', 'jq']);
const RUNNERS = new Set(['bun', 'npm', 'yarn', 'pnpm', 'bunx', 'npx']);

const base = (p: string) => p.replace(/^.*\//, '');
const unquote = (s: string) => s.replace(/^["']|["']$/g, '');

function firstCommand(cmd: string) {
  for (const part of cmd.split(/&&|\|\||[;|\n]/)) {
    const words = part.trim().split(/\s+/).filter(Boolean);
    while (words.length && /^\w+=/.test(words[0])) words.shift();
    if (words.length && !SETUP.has(words[0])) return words;
  }
  return [];
}

function runLabel(args: string[]): [string, string] {
  const [first = '', second = ''] = args;
  if (first === 'test' || (first === 'run' && second === 'test')) return ['Ran', 'the tests'];
  if (first === 'run' && second) return ['Ran', second];
  if (first === 'install' || first === 'i' || first === 'add') return ['Installed', 'packages'];
  return ['Ran', base(first) || 'a script'];
}

const FIXED: Record<string, [string, string]> = {
  ls: ['Listed', 'files'],
  find: ['Listed', 'files'],
  mkdir: ['Made', 'a folder'],
};

const fileLabel = (name: string, args: string[]): [string, string] | undefined =>
  name === 'rm'
    ? ['Deleted', args.map(base).join(', ') || 'files']
    : name === 'mv' || name === 'cp'
      ? [name === 'mv' ? 'Moved' : 'Copied', base(args[0] ?? 'files')]
      : undefined;

function curlLabel(rest: string[]): [string, string] {
  const url = rest.map(unquote).find((a) => /^https?:\/\//.test(a)) ?? '';
  return ['Called', url.replace(/^https?:\/\//, '').replace(/\?.*$/, '') || 'a URL'];
}

function toolLabel(name: string, rest: string[], args: string[]): [string, string] {
  const sub = args[0] ?? '';
  if (name === 'git') return GIT[sub] ?? ['Ran', `git ${sub}`.trim()];
  if (READERS.has(name) && args.length) return ['Read', base(unquote(args[args.length - 1]))];
  if (name === 'grep' || name === 'rg') return ['Searched for', `"${unquote(sub)}"`];
  if (name === 'curl') return curlLabel(rest);
  if (RUNNERS.has(name)) return runLabel(args);
  return ['Ran', name || 'a command'];
}

// A plain sentence for a command the agent gave no description.
export function commandLabel(cmd: string): { verb: string; object: string } {
  const [prog = '', ...rest] = firstCommand(cmd);
  const args = rest.filter((a) => !a.startsWith('-'));
  const name = base(prog);
  const [verb, object] = FIXED[name] ?? fileLabel(name, args) ?? toolLabel(name, rest, args);
  return { verb, object };
}
