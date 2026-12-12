import type { GitRevTree, GraphCommit, GraphPage } from '../../../../shared/protocol';
import { setUi } from '../../app/store';
import { type ConfirmRequest, MenuItem, MenuSeparator, QuickPick, toast } from '../../ui';
import { createStore } from '../../ui/hooks/createStore';
import { copyText } from '../../ui/util';
import { rebaseAsk } from '../refs/mergeAsk';
import { commitChanges, openAllChanges } from './CommitDetails';
import { fetchDetails, fetchPatch, fetchTree } from './gitApi';
import { githubCommit, githubPull } from './github';

type Run = (action: string, body: object) => Promise<boolean>;

export const copy = (text: string | Promise<string>) => {
  // Safari copies only inside the click, so a text still loading goes in as a pending ClipboardItem.
  const done =
    typeof text !== 'string' && typeof ClipboardItem !== 'undefined'
      ? navigator.clipboard.write([
          new ClipboardItem({ 'text/plain': text.then((t) => new Blob([t], { type: 'text/plain' })) }),
        ])
      : Promise.resolve(text).then(copyText);
  done.then(
    () => toast('Copied'),
    () => toast('Could not copy'),
  );
};

export const deleteTag = (name: string, run: Run): ConfirmRequest => ({
  title: `Delete tag ${name}?`,
  detail:
    'The tag is removed from this repository. A copy already pushed stays on origin, and the next fetch brings it back.',
  action: 'Delete',
  run: () => run('delete-tag', { name }),
});

export const deleteRemoteTag = (name: string, run: Run): ConfirmRequest => ({
  title: `Delete tag ${name} from origin?`,
  detail: 'Removes the tag from origin for everyone. The local tag stays.',
  action: 'Delete from Origin',
  run: () => run('delete-remote-tag', { name }),
});

// A worktree for an existing branch, or for a new branch at `at`, next to the repo in `<repo>.worktrees/`.
export const createWorktree = (run: Run, at: { branch: string } | { commit: string }): ConfirmRequest =>
  'branch' in at
    ? {
        title: `Create worktree for ${at.branch}`,
        detail: `Checks out ${at.branch} in a new folder next to the repository.`,
        action: 'Create Worktree',
        icon: 'folder',
        neutral: true,
        run: () => run('worktree-add', { branch: at.branch }),
      }
    : {
        title: `Create worktree at ${at.commit}`,
        detail: 'A new branch is checked out in a new folder next to the repository.',
        action: 'Create Worktree',
        icon: 'folder',
        input: { value: '', placeholder: 'Branch name' },
        run: (name) => run('worktree-add', { name, at: at.commit }),
      };

// HEAD with one parent, not yet on its upstream (ahead of it, or no upstream).
export const undoable = (c: GraphCommit, page: GraphPage | null) =>
  !!page && c.parents.length === 1 && c.refs.some((r) => r.kind === 'head') && (!page.upstream || page.ahead > 0);

// Unpushed commits on HEAD's first-parent line up to and including `c`, when the branch has an upstream: Push to Here
// sends them. 0 when it does not apply.
export const pushCount = (c: GraphCommit, page: GraphPage | null) => {
  if (!page?.upstream) return 0;
  const local = new Set(page.local ?? []);
  const byHash = new Map(page.commits.map((k) => [k.hash, k]));
  const line: string[] = [];
  let at = page.commits.find((k) => k.refs.some((r) => r.kind === 'head'));
  while (at && local.has(at.hash)) {
    line.push(at.hash);
    at = byHash.get(at.parents[0]);
  }
  const i = line.indexOf(c.hash);
  return i < 0 ? 0 : line.length - i;
};

const pushTo = (commit: GraphCommit, count: number, upstream: string, run: Run): ConfirmRequest => ({
  title: `Push ${count} ${count === 1 ? 'commit' : 'commits'} to ${upstream}?`,
  detail: `${upstream} moves to ${commit.hash.slice(0, 7)} ${commit.subject}. Newer commits stay local.`,
  action: 'Push',
  icon: 'repo-push',
  neutral: true,
  run: () => run('push-to', { hash: commit.hash }),
});

const undoCommit = (commit: GraphCommit, run: Run): ConfirmRequest => ({
  title: 'Undo the last commit?',
  detail: `${commit.subject}. The commit is removed and its changes come back staged.`,
  action: 'Undo Commit',
  neutral: true,
  run: () => run('undo-commit', { hash: commit.hash }),
});

// Unpushed commits on HEAD: one can be reworded, squashed or moved earlier when its parent is unpushed too, and moved
// later past its unpushed child on HEAD (`later`, the child's hash).
export const rewritable = (c: GraphCommit, page: GraphPage | null) => {
  const local = page?.local ?? [];
  const reword = c.parents.length <= 1 && local.includes(c.hash);
  const child = page?.commits.find((k) => k.parents.length === 1 && k.parents[0] === c.hash && local.includes(k.hash));
  return {
    reword,
    squash: reword && c.parents.length === 1 && local.includes(c.parents[0]),
    ...(reword && c.parents.length === 1 && child && { later: child.hash }),
  };
};

// A run of unpushed commits on HEAD (newest first), each the parent of the one above it: the hashes Squash Selected folds
// into the oldest.
export const squashable = (chosen: GraphCommit[], onHead: Set<string>, page: GraphPage | null) =>
  onHead.has(chosen[0]?.hash) &&
  chosen.every(
    (c, i) => rewritable(c, page).reword && c.parents.length === 1 && (i === 0 || chosen[i - 1].parents[0] === c.hash),
  )
    ? chosen.map((c) => c.hash)
    : undefined;

const squashCommit = (commit: GraphCommit, run: Run): ConfirmRequest => ({
  title: `Squash ${commit.hash.slice(0, 7)} into its parent?`,
  detail: `${commit.subject}. The two commits become one with both messages, and the commits after it are rewritten.`,
  action: 'Squash',
  neutral: true,
  run: () => run('rewrite', { op: 'squash', hash: commit.hash }),
});

const fixupCommit = (commit: GraphCommit, run: Run): ConfirmRequest => ({
  title: `Fixup ${commit.hash.slice(0, 7)} into its parent?`,
  detail: `${commit.subject}. The two commits become one with the parent's message, and the commits after it are rewritten.`,
  action: 'Fixup',
  neutral: true,
  run: () => run('rewrite', { op: 'fixup', hash: commit.hash }),
});

const editCommit = (commit: GraphCommit, run: Run): ConfirmRequest => ({
  title: `Edit ${commit.hash.slice(0, 7)}?`,
  detail: `${commit.subject}. The rebase stops at this commit: change its files, stage them and Amend, then Continue to replay the commits after it.`,
  action: 'Edit Commit',
  neutral: true,
  run: () => run('rewrite', { op: 'edit', hash: commit.hash }),
});

const dropCommit = (commit: GraphCommit, run: Run): ConfirmRequest => ({
  title: `Drop ${commit.hash.slice(0, 7)}?`,
  detail: `${commit.subject}. The commit and its changes are removed, and the commits after it are rewritten.`,
  action: 'Drop Commit',
  run: () => run('rewrite', { op: 'drop', hash: commit.hash }),
});

// The input holds the subject; the rest of the message is kept.
const rewordCommit = (commit: GraphCommit, run: Run, ask: (req: ConfirmRequest) => void) =>
  fetchDetails(commit.hash).then(
    ({ message }) => {
      const cut = message.indexOf('\n');
      const rest = cut < 0 ? '' : message.slice(cut);
      ask({
        title: `Reword ${commit.hash.slice(0, 7)}`,
        detail: 'The commits after it are rewritten.',
        action: 'Reword',
        icon: 'edit',
        input: { value: cut < 0 ? message : message.slice(0, cut), placeholder: 'Commit message' },
        run: (subject) => run('rewrite', { op: 'reword', hash: commit.hash, message: subject + rest }),
      });
    },
    () => toast('Could not load the commit message'),
  );

const cherryPickSelected = (hashes: string[], run: Run): ConfirmRequest => ({
  title: `Cherry-pick ${hashes.length} commits?`,
  detail: 'They are applied oldest first. A conflict stops it and lists the conflicted files under Changes.',
  action: 'Cherry-pick',
  neutral: true,
  run: () => run('cherry-pick', { hashes }),
});

const revertSelectedAsk = (hashes: string[], run: Run): ConfirmRequest => ({
  title: `Revert ${hashes.length} commits?`,
  detail: 'Each gets a revert commit, newest first. A conflict stops it and lists the conflicted files under Changes.',
  action: 'Revert',
  neutral: true,
  run: () => run('revert-commit', { hashes }),
});

const squashSelected = (hashes: string[], run: Run): ConfirmRequest => ({
  title: `Squash ${hashes.length} commits?`,
  detail: `They become one commit at ${hashes[hashes.length - 1].slice(0, 7)} with all their messages, and the commits after them are rewritten.`,
  action: 'Squash',
  neutral: true,
  run: () => run('rewrite', { op: 'squash', hashes }),
});

// Soft keeps the commits' changes staged, Mixed unstaged; there is no hard reset.
export const resetHere = (commit: { hash: string; subject: string }, run: Run): ConfirmRequest => ({
  title: `Reset current branch to ${commit.hash.slice(0, 7)}?`,
  detail: `${commit.subject}. The branch moves to this commit. Soft keeps the changes since then staged, Mixed keeps them unstaged.`,
  action: 'Soft Reset',
  neutral: true,
  extra: { label: 'Mixed Reset', run: () => run('reset', { mode: 'mixed', hash: commit.hash }) },
  run: () => run('reset', { mode: 'soft', hash: commit.hash }),
});

// Check out `path` as it was in `hash` (from its parent when that commit deleted it), staged under Changes.
export const restoreFile = (hash: string, path: string, run: Run): ConfirmRequest => ({
  title: `Restore ${path} from ${hash.slice(0, 7)}?`,
  detail: 'The working copy of this file is replaced and the result is staged. Its uncommitted changes are lost.',
  action: 'Restore',
  run: () => run('restore-file', { hash, path }),
});

// Browse Files at Revision...'s open quick pick: every file in the commit's tree.
const browsePick = createStore<(GitRevTree & { hash: string }) | null>(null);

const browseFiles = (hash: string) =>
  fetchTree(hash).then(
    (tree) => browsePick.set({ ...tree, hash }),
    () => toast('Could not list the files'),
  );

// Picking a file opens it read-only as it was at the commit, blame at that revision included.
export function BrowsePick() {
  const shown = browsePick.use();
  if (!shown) return null;
  const short = shown.hash.slice(0, 7);
  return (
    <QuickPick
      title={`Files at ${short}`}
      note={shown.truncated ? `The first ${shown.paths.length} files` : undefined}
      items={shown.paths.map((p) => ({ value: p, label: p }))}
      onPick={(path) => {
        browsePick.set(null);
        setUi({ openFile: path, openRev: { hash: shown.hash, path, base: null, view: 'file' }, follow: false });
      }}
      onClose={() => browsePick.set(null)}
    />
  );
}

// A graph commit's ⋯ and right-click menu. Writes ask first, then go through `run` (Changes' git runner).
// The items for two or more selected commits.
function SelectedItems({
  pick,
  revert,
  squash,
  run,
  ask,
}: {
  pick?: string[];
  revert?: string[];
  squash?: string[];
  run: Run;
  ask: (req: ConfirmRequest) => void;
}) {
  return (
    <>
      {pick && (
        <MenuItem icon="git-pull-request" onClick={() => ask(cherryPickSelected(pick, run))}>
          Cherry-Pick Selected ({pick.length})...
        </MenuItem>
      )}
      {revert && (
        <MenuItem icon="discard" onClick={() => ask(revertSelectedAsk(revert, run))}>
          Revert Selected ({revert.length})...
        </MenuItem>
      )}
      {squash && (
        <MenuItem icon="git-merge" onClick={() => ask(squashSelected(squash, run))}>
          Squash Selected ({squash.length})...
        </MenuItem>
      )}
    </>
  );
}

export function CommitMenuItems({
  commit,
  origin,
  run,
  ask,
  onCompare,
  onCompareWith,
  undo,
  rewrite,
  compareSelected,
  pickSelected,
  revertSelected,
  squashSelected: squashing,
  rebaseBranch,
  push,
  onShowInGraph,
}: {
  commit: GraphCommit;
  // A search result row: leave the search and seek the commit in the graph.
  onShowInGraph?: () => void;
  // HEAD, not yet on its upstream: offer Undo Commit.
  undo?: boolean;
  rewrite?: { reword: boolean; squash: boolean; later?: string };
  // Two commits selected: compare them, the older on the left.
  compareSelected?: () => void;
  // Two or more selected non-merge commits off the current branch's history, newest first.
  pickSelected?: string[];
  // Two or more selected commits, all on HEAD's history, newest first.
  revertSelected?: string[];
  // Two or more selected unpushed commits in a row on HEAD's history, newest first.
  squashSelected?: string[];
  // The checked out branch, on a commit off its history: offer to rebase it onto this commit.
  rebaseBranch?: string;
  // An unpushed commit on HEAD's first-parent line: Push to Here sends `count` commits to `upstream`.
  push?: { count: number; upstream: string };
  origin?: string;
  run: Run;
  ask: (req: ConfirmRequest) => void;
  onCompare: (hash: string) => void;
  onCompareWith: (hash: string, worktree?: boolean) => void;
}) {
  const { hash } = commit;
  const short = hash.slice(0, 7);
  const github = githubCommit(origin, hash);
  const pull = githubPull(origin, commit.subject);
  const named = (kind: 'branch' | 'tag', action: string) =>
    ask({
      title: `Create ${kind} at ${short}`,
      detail: commit.subject,
      action: `Create ${kind}`,
      icon: kind === 'tag' ? 'tag' : 'git-branch',
      input: { value: '', placeholder: `${kind === 'tag' ? 'Tag' : 'Branch'} name` },
      run: (name) => run(action, { name, at: hash }),
    });
  const apply = (title: string, action: string, verb: string) =>
    ask({
      title: `${title} ${short}?`,
      detail: `${commit.subject}. A conflict stops it and lists the conflicted files under Changes.`,
      action: verb,
      neutral: true,
      run: () => run(action, { hash }),
    });
  return (
    <>
      {onShowInGraph && (
        <>
          <MenuItem icon="git-commit" onClick={onShowInGraph}>
            Show in Graph
          </MenuItem>
          <MenuSeparator />
        </>
      )}
      <MenuItem
        icon="diff"
        onClick={() =>
          fetchDetails(hash).then(
            (d) => openAllChanges(commitChanges(d), ask),
            () => toast('Could not load the commit'),
          )
        }
      >
        Open All Changes
      </MenuItem>
      <MenuItem icon="files" onClick={() => void browseFiles(hash)}>
        Browse Files at Revision...
      </MenuItem>
      <MenuSeparator />
      <MenuItem icon="copy" onClick={() => copy(hash)}>
        Copy SHA
      </MenuItem>
      <MenuItem icon="copy" onClick={() => copy(fetchDetails(hash).then((d) => d.message))}>
        Copy Message
      </MenuItem>
      <MenuItem icon="copy" onClick={() => copy(fetchPatch(hash))}>
        Copy Changes (Patch)
      </MenuItem>
      {github && (
        <MenuItem icon="github" onClick={() => window.open(github, '_blank', 'noreferrer')}>
          Open on GitHub
        </MenuItem>
      )}
      {pull && (
        <MenuItem icon="git-pull-request" onClick={() => window.open(pull, '_blank', 'noreferrer')}>
          Open Pull Request
        </MenuItem>
      )}
      <MenuSeparator />
      <MenuItem
        icon="git-commit"
        onClick={() =>
          ask({
            title: `Checkout ${short}?`,
            detail: `${commit.subject}. HEAD is detached at this commit: new commits belong to no branch until you create one.`,
            action: 'Checkout',
            neutral: true,
            run: () => run('checkout', { ref: hash }),
          })
        }
      >
        Checkout (Detached)...
      </MenuItem>
      <MenuItem icon="git-branch" onClick={() => named('branch', 'create-branch')}>
        Create Branch Here...
      </MenuItem>
      <MenuItem icon="tag" onClick={() => named('tag', 'create-tag')}>
        Create Tag Here...
      </MenuItem>
      <MenuItem icon="folder" onClick={() => ask(createWorktree(run, { commit: hash }))}>
        Create Worktree Here...
      </MenuItem>
      {commit.refs
        .filter((r) => r.kind === 'tag')
        .flatMap((r) => [
          <MenuItem key={`push ${r.name}`} icon="repo-push" onClick={() => void run('push-tag', { name: r.name })}>
            Push Tag {r.name}
          </MenuItem>,
          <MenuItem key={r.name} icon="trash" onClick={() => ask(deleteTag(r.name, run))}>
            Delete Tag {r.name}...
          </MenuItem>,
          <MenuItem key={`origin ${r.name}`} icon="trash" onClick={() => ask(deleteRemoteTag(r.name, run))}>
            Delete Tag {r.name} from origin...
          </MenuItem>,
        ])}
      {push && (
        <MenuItem icon="repo-push" onClick={() => ask(pushTo(commit, push.count, push.upstream, run))}>
          Push to Here...
        </MenuItem>
      )}
      <MenuItem icon="git-pull-request" onClick={() => apply('Cherry-pick', 'cherry-pick', 'Cherry-pick')}>
        Cherry-pick Commit
      </MenuItem>
      <SelectedItems pick={pickSelected} revert={revertSelected} squash={squashing} run={run} ask={ask} />
      <MenuItem icon="discard" onClick={() => apply('Revert', 'revert-commit', 'Revert')}>
        Revert Commit
      </MenuItem>
      {undo && (
        <MenuItem icon="discard" onClick={() => ask(undoCommit(commit, run))}>
          Undo Commit...
        </MenuItem>
      )}
      {rewrite?.squash && (
        <>
          <MenuItem icon="git-merge" onClick={() => ask(squashCommit(commit, run))}>
            Squash into Parent...
          </MenuItem>
          <MenuItem icon="git-merge" onClick={() => ask(fixupCommit(commit, run))}>
            Fixup into Parent...
          </MenuItem>
        </>
      )}
      {rewrite?.reword && (
        <>
          <MenuItem icon="edit" onClick={() => void rewordCommit(commit, run, ask)}>
            Reword...
          </MenuItem>
          <MenuItem icon="debug-pause" onClick={() => ask(editCommit(commit, run))}>
            Edit Commit...
          </MenuItem>
        </>
      )}
      {rewrite?.squash && (
        <MenuItem icon="arrow-down" onClick={() => void run('rewrite', { op: 'swap', hash })}>
          Move Earlier
        </MenuItem>
      )}
      {rewrite?.later && (
        <MenuItem icon="arrow-up" onClick={() => void run('rewrite', { op: 'swap', hash: rewrite.later })}>
          Move Later
        </MenuItem>
      )}
      {rewrite?.reword && (
        <MenuItem icon="discard" onClick={() => ask(dropCommit(commit, run))}>
          Drop Commit...
        </MenuItem>
      )}
      {rebaseBranch && (
        <MenuItem icon="git-pull-request" onClick={() => ask(rebaseAsk(rebaseBranch, hash, run, short))}>
          Rebase Current Branch onto Here...
        </MenuItem>
      )}
      {!commit.refs.some((r) => r.kind === 'head') && (
        <MenuItem icon="discard" onClick={() => ask(resetHere(commit, run))}>
          Reset Current Branch to Here...
        </MenuItem>
      )}
      <MenuSeparator />
      {compareSelected && (
        <MenuItem icon="git-compare" onClick={compareSelected}>
          Compare Selected
        </MenuItem>
      )}
      <MenuItem icon="git-compare" onClick={() => onCompare(hash)}>
        Compare with HEAD
      </MenuItem>
      <MenuItem icon="git-compare" onClick={() => onCompareWith(hash)}>
        Compare with...
      </MenuItem>
      <MenuItem icon="git-compare" onClick={() => onCompareWith(hash, true)}>
        Compare with Working Tree
      </MenuItem>
    </>
  );
}
