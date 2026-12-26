import { existsSync, realpathSync } from 'node:fs';
import { mkdir, readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { listAll } from '../agent/allChats.js';
import type { Repo, RepoKind, Worktree } from '../../../shared/protocol.js';
import { inside } from '../../../shared/util.js';
import { workspaceDirs } from './files.js';
import { defaultBase, git as gitIn, mainCheckout, safeGit } from './git.js';
import { changedSettings, holdsNothing, holdsOf, holdsText, isCommit, mergedPr, sameFile, unmerged } from './holds.js';
import { exec as run } from '../../../shared/node/exec.js';
import { cached } from '../cached.js';
import { log } from '../log.js';

const paseoMissing = (err: unknown) =>
  (err as { code?: string }).code === 'ENOENT' ||
  /Executable not found|paseo is not (installed|running)|DAEMON_NOT_RUNNING/.test((err as Error)?.message ?? '');
const notInstalled = (err: unknown): never => {
  if (!paseoMissing(err)) throw err;
  throw new Error(`paseo is not ${/not running|NOT_RUNNING/i.test(String(err)) ? 'running' : 'installed'}`);
};
const paseo = (args: string[], timeout: number) => run('paseo', args, { timeout });
const git = async (cwd: string, ...args: string[]) => (await gitIn(cwd, args)).trim();

export const parseBranch = (head: string) => head.replace(/^## (No commits yet on )?/, '').split('...')[0];

export function repoKind(names: string[], pkg = '', name = ''): RepoKind {
  const has = (n: string) => names.includes(n);
  if (has('src-tauri') || has('android') || has('ios') || (has('Cargo.toml') && has('app'))) return 'app';
  if (has('dbt_project.yml') || /dbt/.test(name)) return 'data';
  if (names.some((n) => n.endsWith('.tf')) || has('Pulumi.yaml') || has('helm') || /terraform|infra/.test(name))
    return 'infra';
  if (/"(react|vite|next|vue|svelte)"/.test(pkg)) return 'web';
  if (has('pyproject.toml') || has('requirements.txt') || has('go.mod') || has('package.json') || has('Cargo.toml'))
    return 'service';
  const files = names.filter((n) => n.includes('.') && !n.startsWith('.'));
  if (files.length && files.filter((n) => n.endsWith('.md')).length * 2 >= files.length) return 'docs';
  return 'other';
}

const pkgOf = (dir: string, names: string[]) =>
  names.includes('package.json')
    ? readFile(path.join(dir, 'package.json'), 'utf8').catch(() => '')
    : Promise.resolve('');

const detectKind = async (cwd: string) => {
  const top = await readdir(cwd, { withFileTypes: true }).catch(() => []);
  const names = top.map((d) => d.name);
  if (!names.some((n) => !n.startsWith('.'))) return 'new';
  const kind = repoKind(names, await pkgOf(cwd, names), path.basename(cwd));
  const weak =
    kind === 'docs' ||
    kind === 'other' ||
    (kind === 'service' &&
      !['pyproject.toml', 'requirements.txt', 'go.mod', 'Cargo.toml'].some((n) => names.includes(n)));
  if (!weak) return kind;
  const subs = top
    .filter((d) => d.isDirectory() && !d.name.startsWith('.') && d.name !== 'node_modules')
    .slice(0, 12)
    .map((d) => path.join(cwd, d.name));
  const deep = await Promise.all(
    subs.map(async (d) => {
      const n = await readdir(d).catch(() => [] as string[]);
      return { n, pkg: await pkgOf(d, n) };
    }),
  );
  const inner = repoKind(
    deep.flatMap((d) => d.n),
    deep.map((d) => d.pkg).join('\n'),
  );
  return inner === 'docs' || inner === 'other' ? kind : inner;
};

// One listing is shared by calls within 10 s, and by calls that arrive while it runs.
const repos = cached(() => scanRepos(), 10_000);
export const listRepos = () => repos();

export const isWorkspaceRepo = (dir: string) =>
  workspaceDirs().includes(path.dirname(dir)) &&
  !path.basename(dir).startsWith('.') &&
  existsSync(path.join(dir, '.git'));

async function scanRepos(): Promise<Repo[]> {
  const paseo = (await paseoProjects().catch(() => [])).map((p) => p.path);
  const dirs = await Promise.all(
    workspaceDirs().map(async (root) =>
      (await readdir(root, { withFileTypes: true }).catch(() => []))
        .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
        .map((d) => path.join(root, d.name)),
    ),
  );
  const repos = await Promise.all(
    dirs.flat().map(async (cwd) => {
      const status = await git(cwd, '--no-optional-locks', 'status', '--porcelain', '-b').catch(() => null);
      const base = {
        name: path.basename(cwd),
        root: path.basename(path.dirname(cwd)),
        kind: await detectKind(cwd),
        cwd,
        paseo: paseo.includes(cwd),
      };
      if (status === null)
        return { ...base, branch: '', dirty: 0, lastCommit: (await stat(cwd).catch(() => null))?.mtimeMs ?? 0 };
      const [head, ...files] = status.split('\n');
      const branch = parseBranch(head);
      const lastCommit = Number(await git(cwd, 'log', '-1', '--format=%ct').catch(() => '0')) * 1000;
      return { ...base, branch, dirty: files.filter(Boolean).length, lastCommit };
    }),
  );
  return repos;
}

type Space = { id: string; project: string; repo: string; name: string; cwd: string };

async function paseoSpaces(): Promise<Space[]> {
  const listed = await Promise.all([paseo(['workspace', 'ls', '--json'], 30_000), paseoProjects()]).catch((err) => {
    if (paseoMissing(err)) return null;
    throw err;
  });
  if (!listed) return [];
  const [{ stdout }, projects] = listed;
  return (
    JSON.parse(stdout) as Array<{ workspaceId: string; project: string; name: string; isolation: string; cwd: string }>
  )
    .filter((w) => w.isolation === 'worktree')
    .map((w) => ({
      id: w.workspaceId,
      project: w.project,
      repo: projects.find((p) => p.name === w.project || p.projectId === w.project)?.path ?? '',
      name: w.name,
      cwd: w.cwd,
    }));
}

// The worktrees makeWorktree adds without Paseo.
async function plainSpaces(): Promise<Space[]> {
  const dirs = await Promise.all(
    workspaceDirs().map(async (root) =>
      (await readdir(path.join(root, '.tries'), { withFileTypes: true }).catch(() => []))
        .filter((d) => d.isDirectory())
        .map((d) => path.join(root, '.tries', d.name)),
    ),
  );
  const spaces = await Promise.all(
    dirs.flat().map(async (cwd) => {
      const repo = await mainCheckout(cwd).catch(() => '');
      const name = await git(cwd, 'rev-parse', '--abbrev-ref', 'HEAD').catch(() => '');
      return repo && repo !== cwd
        ? { id: `git:${cwd}`, project: path.basename(repo), repo, name: name || path.basename(cwd), cwd }
        : null;
    }),
  );
  return spaces.filter((w): w is Space => w !== null);
}

export async function listWorktrees(openCwds: string[]): Promise<Worktree[]> {
  const spaces = [...(await paseoSpaces()), ...(await plainSpaces())];
  if (!spaces.length) return [];
  const chats = await listAll();
  return Promise.all(
    spaces.map(async (w) => {
      const lastCommit = Number(await git(w.cwd, 'log', '-1', '--format=%ct').catch(() => '0')) * 1000;
      const status = await git(w.cwd, '--no-optional-locks', 'status', '--porcelain').catch(() => null);
      const dirty = (status ?? '')
        .split('\n')
        .filter(Boolean)
        .map((l) => l.slice(3).split(' -> ').at(-1) ?? '');
      const edits = await Promise.all(
        dirty.map((f) =>
          stat(path.join(w.cwd, f))
            .then((s) => s.mtimeMs)
            .catch(() => 0),
        ),
      );
      const lastChat = chats.filter((c) => c.cwd && inside(c.cwd, w.cwd)).map((c) => c.lastModified);
      const lastActive = Math.max(lastCommit, ...lastChat, ...edits);
      const open = openCwds.some((c) => inside(c, w.cwd));
      const merged = dirty.length ? undefined : await mergedPr(w.cwd).catch(() => undefined);
      const holds =
        status === null
          ? undefined
          : await mainCheckout(w.cwd)
              .then((main) => holdsOf(main, w.cwd, open, dirty.length))
              .catch(() => undefined);
      return {
        ...w,
        dirty: dirty.length,
        lastActive,
        merged,
        holds,
        removable: Boolean(holds && holdsNothing(holds)),
      };
    }),
  );
}

export async function removeWorktree(id: string, openCwds: string[]) {
  const w = (await listWorktrees(openCwds)).find((x) => x.id === id);
  if (!w) throw new Error('Worktree not found');
  if (!w.removable)
    throw new Error(w.holds ? holdsText(w.holds) : 'git could not say what this worktree still holds, so it stays');
  if (id.startsWith('git:')) await git(w.repo, 'worktree', 'remove', w.cwd);
  else await paseo(['workspace', 'archive', id], 60_000).catch(notInstalled);
}

export async function removeRunWorktree(run: { repo?: string; worktree?: string; branch?: string; paseo?: boolean }) {
  const { repo, worktree, branch } = run;
  if (!repo || !worktree || !branch) throw new Error('The run has no worktree');
  // A folder already gone (let go, or removed by hand) only leaves git's record and the branch.
  if (!existsSync(worktree))
    await safeGit(repo, ['worktree', 'prune']).catch(() => {
      /* best effort: a stale record does no harm */
    });
  else if (run.paseo) {
    const id = (await paseoSpaces()).find((w) => w.cwd === worktree)?.id;
    if (id) await paseo(['workspace', 'archive', id], 60_000).catch(notInstalled);
  } else await safeGit(repo, ['worktree', 'remove', '--force', worktree]);
  await safeGit(repo, ['branch', '-D', branch]).catch(() => {
    /* the branch may already be gone */
  });
}

export async function removeHelperWorktree(w: { path: string; branch: string }) {
  const [repo] = w.path.split(`${path.sep}.claude${path.sep}worktrees${path.sep}`);
  if (repo === w.path || !existsSync(path.join(repo, '.git'))) return;
  if (existsSync(w.path)) {
    // One whose settings cannot be compared stays too.
    const changed = await changedSettings(repo, w.path).catch(() => null);
    if (!changed || changed.length) return;
    await safeGit(repo, ['worktree', 'remove', '--force', w.path]).catch(() => {
      /* best effort: a worktree that will not go is left for the user */
    });
  } else
    await safeGit(repo, ['worktree', 'prune']).catch(() => {
      /* best effort: a stale record does no harm */
    });
  const unmerged = await safeGit(repo, ['cherry', 'HEAD', w.branch]).then(
    (out) => /^\+/m.test(out),
    () => true,
  );
  if (!unmerged)
    await safeGit(repo, ['branch', '-D', w.branch]).catch(() => {
      /* the branch may already be gone */
    });
}

const STAMP = '--format=%at %s';

// A commit picked with a conflict solved is another patch, but keeps its author time and subject.
async function isMerged(cwd: string, branch: string) {
  const picked = await safeGit(cwd, ['cherry', 'HEAD', branch]);
  const left = [...picked.matchAll(/^\+ (\S+)/gm)].map((m) => m[1]);
  if (!left.length) return true;
  const base = (await safeGit(cwd, ['merge-base', 'HEAD', branch])).trim();
  const ours = new Set((await safeGit(cwd, ['log', STAMP, `${base}..HEAD`])).split('\n'));
  const theirs = await safeGit(cwd, ['log', '--no-walk', STAMP, ...left]);
  return theirs
    .trim()
    .split('\n')
    .every((l) => ours.has(l));
}

// Commits a chat made after its pull request merged, up to `head`.
export type Late = { pr: number; commits: number; head: string };

// Removes a chat's worktree and branch once every commit in it is on the default branch or in its merged pull request.
// One with uncommitted files, other commits or a changed .env stays.
export async function removeMergedTree(repo: string, dir: string): Promise<{ gone: boolean; late?: Late }> {
  if ((await safeGit(dir, ['status', '--porcelain'])).trim()) return { gone: false };
  const branch = (await safeGit(dir, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
  if (branch === 'HEAD') return { gone: false };
  const { left, after } = await unmerged(dir);
  if (left.length)
    return { gone: false, ...(after !== undefined && { late: { pr: after, commits: left.length, head: left[0] } }) };
  if ((await changedSettings(repo, dir)).length) return { gone: false };
  await removeTree(repo, dir);
  await safeGit(repo, ['branch', '-D', branch]).catch(() => {
    /* Paseo may have removed the branch */
  });
  return { gone: true };
}

export const removeTree = async (repo: string, dir: string, force = false) => {
  const id = (await paseoSpaces()).find((w) => w.cwd === dir)?.id;
  if (id) await paseo(['workspace', 'archive', id], 60_000);
  else await safeGit(repo, ['worktree', 'remove', ...(force ? ['--force'] : []), dir]);
};

// Notes on a branch that Mekk made it, and for which worktree. git keeps the note when the branch gets another name.
export const markMade = (repo: string, branch: string, dir: string) =>
  safeGit(repo, ['config', `branch.${branch}.mekk`, dir]).catch((err) =>
    log('worktree', `could not mark the branch ${branch}`, err),
  );

// Removes the worktree of a chat the user deleted. Uncommitted files are committed to its branch first, and a branch that
// is not merged stays: its name comes back. null when the folder stays, because its .env or the like was changed.
export async function removeDeletedTree(repo: string, dir: string, fallback: string) {
  if ((await removeMergedTree(repo, dir)).gone) return undefined;
  if ((await changedSettings(repo, dir)).length) return null;
  let branch = (await safeGit(dir, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
  if (branch === 'HEAD') {
    branch = fallback;
    await safeGit(dir, ['switch', '-q', '-c', branch]);
  }
  if ((await safeGit(dir, ['status', '--porcelain'])).trim()) {
    await safeGit(dir, ['add', '-A']);
    await safeGit(dir, ['-c', 'commit.gpgSign=false', 'commit', '-q', '-m', 'Keep uncommitted work of a deleted chat']);
  }
  await removeTree(repo, dir);
  return branch;
}

// Removes a helper's worktree and branch once its commits are on the checkout. git refuses one with uncommitted or
// untracked files, and one with a changed .env stays.
export async function removeMergedHelper(cwd: string, w: { path: string; branch: string }) {
  const [repo] = w.path.split(`${path.sep}.claude${path.sep}worktrees${path.sep}`);
  if (repo === w.path || !existsSync(w.path)) return false;
  try {
    if (!(await isMerged(cwd, w.branch)) || (await changedSettings(repo, w.path)).length) return false;
    await safeGit(cwd, ['worktree', 'remove', w.path]);
    await safeGit(cwd, ['branch', '-D', w.branch]);
    return true;
  } catch {
    return false;
  }
}

export type TaskTree = {
  dir: string;
  branch: string;
  // The build's folder inside the worktree.
  cwd: string;
};

// Where a build's task gets its worktree: a hidden folder beside the repo, as makeWorktree uses without Paseo.
export async function taskTree(cwd: string, name: string): Promise<TaskTree> {
  const repo = await mainCheckout(cwd);
  const prefix = (await safeGit(cwd, ['rev-parse', '--show-prefix'])).replace(/\n$/, '');
  const dir = path.join(realpathSync(path.dirname(repo)), '.tries', `${path.basename(repo)}-${name}`);
  return { dir, branch: `mekk/${name}`, cwd: path.join(dir, prefix) };
}

// Adds a task's worktree at `base`, or puts back one whose folder is gone at its branch.
export async function addTaskTree(cwd: string, tree: TaskTree, base: string) {
  const old = await isCommit(cwd, `refs/heads/${tree.branch}`);
  const at = old ? [tree.dir, tree.branch] : ['--no-track', '-b', tree.branch, tree.dir, base];
  await safeGit(cwd, ['worktree', 'add', '-q', ...(old ? ['-f'] : []), ...at]);
  await markMade(cwd, tree.branch, tree.dir);
  await mkdir(tree.cwd, { recursive: true });
}

// What is not committed in a task's worktree. A copy of an untracked file from the checkout, which readyTree makes, is
// left out: `copies` says whether there are any. Without the optional lock, which would make a git command of the agent
// there fail.
export async function looseIn(dir: string) {
  const repo = await mainCheckout(dir);
  const parts = (await safeGit(dir, ['--no-optional-locks', 'status', '--porcelain', '-z', '-uall']))
    .split('\0')
    .filter(Boolean);
  const files: string[] = [];
  let copies = false;
  for (let i = 0; i < parts.length; i++) {
    const file = parts[i].slice(3);
    const there = path.join(repo, file);
    const copy =
      parts[i].startsWith('??') &&
      (/^\.(mekk|agentview)\//.test(file) ? existsSync(there) : await sameFile(there, path.join(dir, file)));
    if (copy) copies = true;
    else files.push(file);
    // A rename's old path is the next part.
    if (/^[RC]/.test(parts[i])) i++;
  }
  return { files, copies };
}

// Removes a task's worktree and branch once all of it is on the branch of the build's folder. False when something in it
// is not, and it then stays.
export async function removeTaskTree(cwd: string, tree: TaskTree) {
  const merged = (ref: string) =>
    safeGit(cwd, ['merge-base', '--is-ancestor', ref, 'HEAD']).then(
      () => true,
      () => false,
    );
  if (existsSync(tree.dir)) {
    const tip = (await safeGit(tree.dir, ['rev-parse', 'HEAD'])).trim();
    if (!(await merged(tip))) return false;
    const { files, copies } = await looseIn(tree.dir);
    if (files.length || (await changedSettings(await mainCheckout(cwd), tree.dir)).length) return false;
    await safeGit(cwd, ['worktree', 'remove', ...(copies ? ['--force'] : []), tree.dir]);
  } else
    await safeGit(cwd, ['worktree', 'remove', '--force', tree.dir]).catch(() => {
      /* git may have dropped its record already */
    });
  const ref = `refs/heads/${tree.branch}`;
  if (!(await isCommit(cwd, ref))) return true;
  if (!(await merged(ref))) return false;
  await safeGit(cwd, ['branch', '-q', '-D', tree.branch]);
  return true;
}

async function paseoProjects() {
  const { stdout } = await paseo(['project', 'ls', '--json'], 30_000).catch(notInstalled);
  return JSON.parse(stdout) as Array<{ projectId: string; name: string; path: string }>;
}

async function worktreeBase(repo: string) {
  return (await defaultBase(repo)).replace(/^origin\//, '');
}

export async function createWorktree(repo: string, branch: string, from?: string) {
  if (branch.startsWith('-') || !/^[\w./-]+$/.test(branch)) throw new Error('Invalid branch name');
  if (!(await paseoProjects()).some((p) => p.path === repo)) throw new Error('This repo is not a Paseo project');
  const base = from ?? (await worktreeBase(repo));
  await git(repo, 'check-ref-format', '--branch', branch).catch(() => {
    throw new Error(`Invalid branch name: ${branch}`);
  });
  const { stdout } = await paseo(
    [
      'workspace',
      'create',
      '--isolation',
      'worktree',
      '--path',
      repo,
      '--mode',
      'branch-off',
      '--new-branch',
      branch,
      '--base',
      base,
      '--json',
    ],
    300_000,
  ).catch(notInstalled);
  const out = JSON.parse(stdout);
  const cwd: string | undefined = out.cwd ?? out.workspace?.cwd;
  if (cwd) return cwd;
  const id = out.workspaceId ?? out.workspace?.workspaceId;
  const made = (await paseoSpaces()).find((w) => w.id === id);
  if (!made) throw new Error('Paseo created the worktree but did not report its folder');
  return made.cwd;
}
