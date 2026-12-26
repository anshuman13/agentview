import { existsSync, realpathSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ChatTreeInfo } from '../../../shared/protocol.js';
import { jsonFile, readJsonSync } from '../../../shared/node/json.js';
import { errText, inside, plural, withoutKeys } from '../../../shared/util.js';
import { log } from '../log.js';
import { defaultBase, git, mainCheckout, safeGit } from './git.js';
import { branchSlug, makeWorktree } from './makeWorktree.js';
import { readyTree } from './readyTree.js';
import { onDefault } from './holds.js';
import { markMade, removeDeletedTree, removeMergedTree } from './worktrees.js';

// Every chat started in a git project works in a worktree of its own. This holds which one, by session id.
export type SavedTree = {
  repo: string;
  // Not set until the chat's first edit, and again once the worktree was removed after its merge.
  dir?: string;
  // The checkouts this chat must not write to besides the main one: its earlier worktrees, and its parent's for a fork.
  old?: string[];
  // Those of them that this chat worked in itself.
  made?: string[];
  // The branch a fork starts from.
  from?: string;
  // The chat runs in the worktree itself, as a build does.
  own?: true;
  // The last commit the chat has said its worktree stays for.
  told?: string;
};
type Saved = Record<string, SavedTree>;

const FILE = path.join(os.homedir(), '.mekk', 'chat-trees.json');
const store = jsonFile<Saved>(FILE, {});

export const savedTree = (sessionId: string | null | undefined): SavedTree | undefined =>
  sessionId ? readJsonSync<Saved>(FILE, {})[sessionId] : undefined;
export const saveTree = (sessionId: string, tree: SavedTree) =>
  store.update((all) =>
    JSON.stringify(all[sessionId]) === JSON.stringify(tree) ? all : { ...all, [sessionId]: tree },
  );

export const savedTrees = () => store.read();
export const forgetTrees = (ids: string[]) => store.update((all) => withoutKeys(all, ids));

// Mekk's own repo is left out for now: only its main checkout may compile Rust (a card on the board has the review).
const MEKK = path.resolve(import.meta.dir, '../../..');

// The main checkout cwd is in, when chats there get a worktree: not for a linked worktree or a repo without a commit.
export async function treeRepo(cwd: string, mekk = MEKK) {
  try {
    const real = realpathSync(cwd);
    const repo = await mainCheckout(real);
    const top = (await git(real, ['rev-parse', '--show-toplevel'])).trim();
    if (top !== repo || repo === mekk || !statSync(path.join(repo, '.git')).isDirectory()) return null;
    await git(repo, ['rev-parse', '--verify', '-q', 'HEAD']);
    return repo;
  } catch {
    return null;
  }
}

// Inside the main checkout but not part of it: helpers' worktrees, and specs and designs, which stay there.
const APART = ['.claude/worktrees', '.mekk', '.agentview', '.git'];

const quoted = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export async function treeInfo(cwd: string, shared: boolean): Promise<ChatTreeInfo | null> {
  try {
    const branch = (await safeGit(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
    if (shared) return { branch, shared: true };
    const dirty = (await safeGit(cwd, ['--no-optional-locks', 'status', '--porcelain']))
      .split('\n')
      .filter(Boolean).length;
    const base = await defaultBase(cwd, undefined, 'main');
    const ahead = (await onDefault(cwd))
      ? 0
      : Number(await safeGit(cwd, ['rev-list', '--count', `${base}..HEAD`]).catch(() => '0'));
    return { branch, ...(dirty && { dirty }), ...(ahead && { ahead }) };
  } catch {
    return null;
  }
}

// Whether cwd is in a linked worktree, as a job's chat or one started in a worktree is.
export const linkedTree = async (cwd: string) => {
  try {
    const dirs = await git(cwd, ['rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir']);
    const [own, common] = dirs.trim().split('\n');
    return own !== common;
  } catch {
    return false;
  }
};

type Hooks = {
  title(): string;
  sessionId(): string | null;
  changed(): void;
  failed(text: string): void;
  // The worktree stays, and why.
  kept(text: string): void;
};

export class ChatTree {
  private making: Promise<string | null> | null = null;
  // A worktree that could not be made leaves the chat in the shared folder.
  private off = false;
  private links: string[] | null = null;

  constructor(
    private saved: SavedTree,
    private cwd: string,
    private hooks: Hooks,
  ) {
    this.cwd = saved.own ? cwd : realpathSync(cwd);
  }

  get repo() {
    return this.saved.repo;
  }

  get own() {
    return Boolean(this.saved.own);
  }

  get dir() {
    return this.saved.dir && existsSync(this.saved.dir) ? this.saved.dir : undefined;
  }

  // The chat's folder in the worktree.
  get folder() {
    const { dir } = this;
    return dir && (this.own ? this.cwd : this.inTree(this.cwd, dir));
  }

  // What a sandbox must also let the chat write: the folders the worktree links to.
  get linked() {
    this.links ??= ['.mekk', '.agentview'].map((d) => path.join(this.repo, d)).filter((d) => existsSync(d));
    return this.links;
  }

  save() {
    const id = this.hooks.sessionId();
    if (id)
      void saveTree(id, this.saved).catch((err) => {
        log('worktree', 'could not save the worktree of a chat', err);
      });
  }

  // The worktree, made on the first call. null when it cannot be made, and the chat then works in the shared folder.
  async ensure(): Promise<string | null> {
    const { dir } = this;
    if (dir) return dir;
    if (this.off) return null;
    this.making ??= this.make().finally(() => (this.making = null));
    return this.making;
  }

  private async make() {
    const { repo, from, old = [], dir: gone, made: had = [] } = this.saved;
    try {
      const made = await makeWorktree(repo, `chat/${branchSlug(this.hooks.title())}`, from);
      const dir = realpathSync(made.dir);
      await readyTree(repo, dir, made.paseo).catch((err) =>
        log('worktree', `could not set up ${path.basename(dir)}`, err),
      );
      await markMade(repo, made.branch, dir);
      const mine = gone && !had.includes(gone) ? [...had, gone] : had;
      this.saved = {
        repo,
        dir,
        old: gone && !old.includes(gone) ? [...old, gone] : old,
        ...(mine.length && { made: mine }),
      };
      this.save();
      this.hooks.changed();
      return dir;
    } catch (err) {
      this.off = true;
      this.hooks.failed(`Could not make a worktree, so this chat works in the shared folder: ${errText(err)}`);
      return null;
    }
  }

  // Removes the worktree when its work is merged. Commits made after the merge keep it, which the chat says once.
  async tidy() {
    const { dir } = this;
    if (!dir) return;
    const { gone, late } = await removeMergedTree(this.repo, dir);
    if (gone) this.hooks.changed();
    if (!late || late.head === this.saved.told) return;
    this.saved = { ...this.saved, told: late.head };
    this.save();
    const were = late.commits === 1 ? 'was' : 'were';
    this.hooks.kept(
      `Pull request #${late.pr} is merged. This chat has ${plural(late.commits, 'commit')} that ${were} made after it, so its worktree stays. Ask here to open a pull request for ${late.commits === 1 ? 'it' : 'them'}.`,
    );
  }

  // Whether file is in a checkout this chat must not write to.
  shared(file: string) {
    if (this.off) return false;
    if (this.saved.old?.some((o) => inside(file, o))) return true;
    return inside(file, this.repo) && !APART.some((d) => inside(file, path.join(this.repo, d)));
  }

  inTree(file: string, dir: string) {
    const from = this.saved.old?.find((o) => inside(file, o)) ?? this.repo;
    return path.join(dir, path.relative(from, file));
  }

  // Whether a command names one of those checkouts.
  names(command: string) {
    const home = os.homedir();
    const text = command.replace(/(^|[\s"'=])(~|\$HOME|\$\{HOME\})(?=\/)/g, `$1${home}`);
    const apart = APART.map(quoted).join('|');
    return [this.repo, ...(this.saved.old ?? [])].some((d) =>
      new RegExp(`(^|[^\\w./-])${quoted(d)}(?![\\w.-])(?!/(${apart})(?![\\w.-]))`).test(text),
    );
  }

  // What the chat's agent is told at the start.
  rules() {
    const { repo } = this;
    return [
      this.own
        ? `You work in a git worktree of your own; the shared checkout is ${repo}.`
        : `Mekk gives this chat a git worktree and branch of its own at its first edit, because other chats and the user share ${repo}. An edit there is refused with the worktree's path, and commands run in the worktree by themselves.`,
      'Never write to the shared checkout or switch its branch.',
      `Installed packages and untracked settings are already in the worktree. If the project's rules name branches a certain way, rename yours with git branch -m before the first push.`,
      `When the work is done, commit it, rebase onto the default branch, run the project's checks, and push the way the project's own rules say: a pull request where it uses them, else push HEAD to the default branch. In a repo without a remote, run git -C ${repo} merge --ff-only <your branch>. If those rules or the user say to ask before committing or pushing, ask. A build brief that says not to push goes first.`,
      'Leave the worktree in place: Mekk removes it once its work is merged.',
    ].join(' ');
  }

  // For the first refused edit: what the user has open in the shared checkout.
  async note() {
    const branch = (await git(this.repo, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => '')).trim();
    const loose = (await git(this.repo, ['status', '--porcelain']).catch(() => '')).split('\n').filter(Boolean).length;
    if (!loose) return '';
    return ` The shared checkout (on ${branch}) has ${loose} uncommitted ${loose === 1 ? 'file' : 'files'} that are not in your worktree. If the task is about them, say so to the user; read them with git -C ${this.repo} diff.`;
  }
}

// Removes the worktrees whose work is merged and that no open chat uses, `busy` telling which those are.
export async function sweepTrees(busy: (dir: string) => boolean) {
  const dirs = new Map(Object.values(await store.read()).flatMap((t) => (t.dir ? [[t.dir, t.repo] as const] : [])));
  for (const [dir, repo] of dirs) {
    if (busy(dir) || !existsSync(dir)) continue;
    await removeMergedTree(repo, dir).catch((err) => log('worktree', `could not tidy ${path.basename(dir)}`, err));
  }
}

// The user deleted these chats: their worktrees go, and what was not merged stays on its branch. A chat taken back from the
// bin goes on from that branch. A folder with a changed .env stays, and stays the chat's.
export async function deleteTrees(sessionIds: string[]) {
  const all = await store.read();
  const mine = sessionIds.flatMap((id) => (all[id]?.dir ? [all[id]] : []));
  for (const [dir, { repo, own }] of new Map(mine.map((t) => [t.dir as string, t]))) {
    if (!existsSync(dir)) continue;
    const from = await removeDeletedTree(repo, dir, `chat/kept-${path.basename(dir)}`);
    if (from === null) continue;
    await store.update((now) =>
      Object.fromEntries(
        Object.entries(now).map(([id, t]) => {
          if (t.dir !== dir) return [id, t];
          return [
            id,
            own
              ? { ...t, from }
              : { repo, old: [...(t.old ?? []), dir], made: [...(t.made ?? []), dir], ...(from && { from }) },
          ];
        }),
      ),
    );
  }
}

// Puts back the folder of a build chat that came back from the bin.
export async function reviveTree({ repo, dir, from, own }: SavedTree) {
  if (!own || !dir || !from || existsSync(dir)) return;
  await git(repo, ['worktree', 'add', dir, from]);
  await readyTree(repo, dir);
}

// A worktree for a chat that runs in it from the start, such as a build.
export async function ownTree(cwd: string, title: string) {
  const repo = await treeRepo(cwd);
  if (!repo) return null;
  const made = await makeWorktree(repo, `chat/${branchSlug(title)}`);
  const dir = realpathSync(made.dir);
  await markMade(repo, made.branch, dir);
  await readyTree(repo, dir, made.paseo);
  return { cwd: path.join(dir, path.relative(repo, realpathSync(cwd))), saved: { repo, dir, own: true as const } };
}
