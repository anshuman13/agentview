import { git } from '../git.js';
import { arg, type Body, isAncestor, parentsOf, pushed, text } from './actionArgs.js';
import { operation } from './graph.js';
import { guardedGit } from './guard.js';

// The todo lines of REWRITE_HASH (hashes split by spaces) become REWRITE_OP; the editor fails (and the rebase stops) when no line matches.
const TODO_EDITOR =
  'f() { awk \'BEGIN { k=split(ENVIRON["REWRITE_HASH"], h, " ") } $1=="pick" { for (i=1; i<=k; i++) if (index(h[i], $2)==1) { $1=ENVIRON["REWRITE_OP"]; n++; break } } { print } END { exit !n }\' "$1" > "$1.av" && mv "$1.av" "$1"; }; f';

// The pick line of REWRITE_HASH moves above the pick line before it; fails when that line is not right after another pick.
const SWAP_EDITOR =
  'f() { awk \'held != "" { if ($1=="pick" && index(ENVIRON["REWRITE_HASH"], $2)==1) { print; print held; held=""; n++; next } print held; held="" } $1=="pick" && !n { held=$0; next } { print } END { if (held != "") print held; exit !n }\' "$1" > "$1.av" && mv "$1.av" "$1"; }; f';

// The commit `git rebase -i` starts after (undefined: --root), once the rewrite is allowed.
async function rewriteBase(cwd: string, hash: string, op: 'squash' | 'fixup' | 'reword' | 'edit' | 'drop' | 'swap') {
  if (!(await isAncestor(cwd, hash))) throw new Error('This commit is not on the current branch');
  const parents = await parentsOf(cwd, hash);
  if (parents.length > 1) throw new Error('A merge commit cannot be rewritten');
  const target = op === 'squash' || op === 'fixup' || op === 'swap' ? parents[0] : hash;
  if (!target) throw new Error(`The first commit has no parent to ${op === 'swap' ? 'move past' : 'squash into'}`);
  if ((await pushed(cwd, hash)) || (await pushed(cwd, target))) throw new Error('This commit is already pushed');
  const base: string | undefined = (await parentsOf(cwd, target))[0];
  if (op === 'swap' && !base) throw new Error('The first commit cannot be moved');
  if ((await git(cwd, ['rev-list', '--merges', base ? `${base}..HEAD` : 'HEAD'])).trim())
    throw new Error('A merge between this commit and HEAD cannot be rewritten');
  if ((await git(cwd, ['status', '--porcelain', '--untracked-files=no'])).trim())
    throw new Error('Commit or stash your changes first');
  return base;
}

// Contiguous commits on HEAD's first-parent line, all unpushed: the newer ones squash into the oldest in one rebase.
async function squashMany(cwd: string, hashes: unknown[]) {
  if (hashes.length < 2 || hashes.some((h) => typeof h !== 'string' || !/^[0-9a-f]{4,40}$/.test(h)))
    throw new Error('Pick two or more commits');
  const full = (await git(cwd, ['rev-parse', ...(hashes as string[]).map((h) => `${h}^{commit}`)])).trim().split('\n');
  const line = (await git(cwd, ['rev-list', '--first-parent', '--max-count=1000', 'HEAD'])).trim().split('\n');
  const at = [...new Set(full)].map((h) => line.indexOf(h)).sort((a, b) => a - b);
  if (at.includes(-1)) throw new Error('These commits are not on the current branch');
  if (at.some((n, i) => i > 0 && n !== at[i - 1] + 1)) throw new Error('Pick commits next to each other');
  const oldest = line[at[at.length - 1]];
  const base = await rewriteBase(cwd, oldest, 'drop');
  const env = {
    GIT_SEQUENCE_EDITOR: TODO_EDITOR,
    GIT_EDITOR: 'true',
    REWRITE_HASH: at
      .slice(0, -1)
      .map((n) => line[n])
      .join(' '),
    REWRITE_OP: 'squash',
  };
  return rebaseTodo(cwd, base, env);
}

async function rebaseTodo(cwd: string, base: string | undefined, env: Record<string, string>) {
  try {
    return await guardedGit(cwd, ['rebase', '-i', base ?? '--root'], undefined, env);
  } catch (err) {
    if ((await operation(cwd)) === 'rebase') throw new Error('Rewriting stopped on conflicts');
    throw err;
  }
}

// Squash a commit into its parent (messages combined), fix it up into its parent (the parent's message kept), reword it,
// stop at it to edit (amend, then continue), drop it or swap it with its parent, through `git rebase -i`. Only unpushed commits
// on the current branch, with a clean tree and no merge between them and HEAD.
async function rewrite(cwd: string, body: Body) {
  const op = text(body, 'op');
  if (op !== 'squash' && op !== 'fixup' && op !== 'reword' && op !== 'edit' && op !== 'drop' && op !== 'swap')
    throw new Error('op must be squash, fixup, reword, edit, drop or swap');
  if (op === 'squash' && Array.isArray(body.hashes)) return squashMany(cwd, body.hashes);
  const hash = (await git(cwd, ['rev-parse', '--verify', `${arg(body, 'hash', 'commit')}^{commit}`])).trim();
  const message = String(body.message ?? '');
  if (op === 'reword' && !message.trim()) throw new Error('Commit message is empty');
  const base = await rewriteBase(cwd, hash, op);
  const env = {
    GIT_SEQUENCE_EDITOR: op === 'swap' ? SWAP_EDITOR : TODO_EDITOR,
    GIT_EDITOR: message.trim() ? 'f() { printf "%s\\n" "$REWRITE_MESSAGE" > "$1"; }; f' : 'true',
    REWRITE_HASH: hash,
    REWRITE_OP: op,
    REWRITE_MESSAGE: message,
  };
  return rebaseTodo(cwd, base, env);
}

export const REWRITE_ACTIONS: Record<string, (cwd: string, body: Body) => Promise<unknown>> = { rewrite };
