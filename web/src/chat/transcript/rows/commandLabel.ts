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

// A plain sentence for a command the agent gave no description.
export function commandLabel(cmd: string): { verb: string; object: string } {
  const [prog = '', ...rest] = firstCommand(cmd);
  const args = rest.filter((a) => !a.startsWith('-'));
  const name = base(prog);
  const label = ((): [string, string] => {
    if (name === 'git') return GIT[args[0] ?? ''] ?? ['Ran', `git ${args[0] ?? ''}`.trim()];
    if (READERS.has(name) && args.length) return ['Read', base(unquote(args[args.length - 1]))];
    if (name === 'grep' || name === 'rg') return ['Searched for', `"${unquote(args[0] ?? '')}"`];
    if (name === 'ls' || name === 'find') return ['Listed', 'files'];
    if (name === 'curl') {
      const url = rest.map(unquote).find((a) => /^https?:\/\//.test(a)) ?? '';
      return ['Called', url.replace(/^https?:\/\//, '').replace(/\?.*$/, '') || 'a URL'];
    }
    if (RUNNERS.has(name)) return runLabel(args);
    if (name === 'rm') return ['Deleted', args.map(base).join(', ') || 'files'];
    if (name === 'mkdir') return ['Made', 'a folder'];
    if (name === 'mv' || name === 'cp') return [name === 'mv' ? 'Moved' : 'Copied', base(args[0] ?? 'files')];
    return ['Ran', name || 'a command'];
  })();
  return { verb: label[0], object: label[1] };
}
