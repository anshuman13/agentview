import { useEffect, useState } from 'react';
import type { GitRefs, RefBranch } from '../../../../shared/protocol';
import { type ConfirmRequest, MenuItem, MenuSeparator, QuickPick, toast } from '../../ui';
import { createStore } from '../../ui/hooks/createStore';
import { createWorktree } from '../graph/CommitMenu';
import { fetchRefs } from '../graph/gitApi';
import { mergeAsk, rebaseAsk } from './mergeAsk';

// `onError` sees a failure's text first and answers true when it handled it.
type Run = (action: string, body: object, onError?: (error: string) => boolean) => Promise<boolean>;

// Set Upstream...'s open quick pick: the branch, its runner and the remote branches to pick from.
const upstreamPick = createStore<{ name: string; upstream?: string; remotes: string[]; run: Run } | null>(null);

const NO_UPSTREAM = '\0none';

export function UpstreamPick() {
  const shown = upstreamPick.use();
  if (!shown) return null;
  return (
    <QuickPick
      title={`Upstream of ${shown.name}`}
      items={[
        { value: NO_UPSTREAM, label: 'No upstream', detail: 'git branch --unset-upstream' },
        ...shown.remotes.map((r) => ({ value: r, label: r })),
      ]}
      current={shown.upstream ?? NO_UPSTREAM}
      onPick={(upstream) => {
        upstreamPick.set(null);
        void shown.run('set-upstream', { name: shown.name, upstream: upstream === NO_UPSTREAM ? '' : upstream });
      }}
      onClose={() => upstreamPick.set(null)}
    />
  );
}

const remoteBranches = (refs: GitRefs) =>
  refs.remotes.flatMap((r) => r.branches.map((b) => `${r.name}/${b.name}`)).filter((r) => !r.endsWith('/HEAD'));

// Push when the branch is ahead or has no upstream, Fast-forward when only behind, and Set Upstream...; a graph label
// passes no `branch`, so its track state is read from the ref lists.
function SyncItems({ name, branch, run }: { name: string; branch?: RefBranch; run: Run }) {
  const [refs, setRefs] = useState<GitRefs>();
  useEffect(() => {
    if (!branch) fetchRefs().then(setRefs, () => setRefs(undefined));
  }, [branch]);
  const b = branch ?? refs?.branches.find((x) => x.name === name);
  const pickUpstream = () =>
    fetchRefs().then(
      (r) => upstreamPick.set({ name, upstream: b?.gone ? undefined : b?.upstream, remotes: remoteBranches(r), run }),
      () => toast('Could not list the remote branches'),
    );
  return (
    <>
      {b && (b.ahead > 0 || !b.upstream || b.gone) && (
        <MenuItem icon="repo-push" onClick={() => void run('push-branch', { name })}>
          Push {name}
        </MenuItem>
      )}
      {b?.upstream && !b.gone && b.behind > 0 && !b.ahead && (
        <MenuItem icon="repo-pull" onClick={() => void run('ff-branch', { name })}>
          Fast-forward {name}
        </MenuItem>
      )}
      <MenuItem icon="link" onClick={() => void pickUpstream()}>
        Set Upstream...
      </MenuItem>
    </>
  );
}

// Create Branch From..., which checks the new branch out.
export const branchFromAsk = (at: string, run: Run): ConfirmRequest => ({
  title: `Create branch from ${at}`,
  detail: 'The new branch is checked out.',
  action: 'Create branch',
  icon: 'git-branch',
  input: { value: '', placeholder: 'Branch name' },
  run: (name) => run('create-branch', { name, at, checkout: true }),
});

const UNMERGED = /not fully merged: (\d+) commits? (?:is|are) only on it/;

// Delete Branch, and on git's "not fully merged" refusal a second Confirm that retries with `git branch -D`.
export function deleteBranchAsk(name: string, run: Run, ask: (r: ConfirmRequest) => void): ConfirmRequest {
  const unmerged = (error: string) => {
    const n = UNMERGED.exec(error)?.[1];
    if (!n) return false;
    ask({
      title: `Delete ${name} anyway?`,
      detail: `${name} is not merged into its upstream or the checked out branch. Runs git branch -D ${name}.`,
      warning: `Its ${n === '1' ? 'unmerged commit is' : `${n} unmerged commits are`} lost.`,
      action: 'Delete',
      run: () => run('delete-branch', { name, force: true }),
    });
    return true;
  };
  return {
    title: `Delete branch ${name}?`,
    detail: 'Git refuses a branch with commits not merged anywhere.',
    action: 'Delete',
    run: () => run('delete-branch', { name }, unmerged),
  };
}

// The branch and ref menus of the Branches, Remotes and Tags lists and of the graph's ref labels. `current` is the
// checked out branch: its own menu has no Merge, Rebase or Delete.
export function refMenus({
  run,
  ask,
  onCompareWith,
  current,
}: {
  run: Run;
  ask: (r: ConfirmRequest) => void;
  onCompareWith: (ref: string, worktree?: boolean) => void;
  current?: string;
}) {
  const branchFrom = (at: string) => ask(branchFromAsk(at, run));
  const refMenu = (ref: string, detached = false) => (
    <>
      <MenuItem icon="check" onClick={() => void run('checkout', { ref })}>
        {detached ? 'Checkout (Detached)' : 'Checkout'}
      </MenuItem>
      <MenuItem icon="git-branch" onClick={() => branchFrom(ref)}>
        Create Branch From...
      </MenuItem>
      <MenuItem icon="git-compare" onClick={() => onCompareWith(ref)}>
        Compare with...
      </MenuItem>
      <MenuItem icon="git-compare" onClick={() => onCompareWith(ref, true)}>
        Compare with Working Tree
      </MenuItem>
    </>
  );
  const renameItem = (from: string) => (
    <MenuItem
      icon="edit"
      onClick={() =>
        ask({
          title: `Rename branch ${from}`,
          detail:
            from === current
              ? 'This is the checked out branch; its upstream setting moves with it.'
              : 'Its upstream setting moves with it.',
          action: 'Rename',
          icon: 'edit',
          neutral: true,
          input: { value: from, placeholder: 'Branch name' },
          run: (name) => run('rename-branch', { from, name }),
        })
      }
    >
      Rename Branch...
    </MenuItem>
  );
  const currentMenu = (name: string) => (
    <>
      {refMenu(name)}
      <MenuSeparator />
      {renameItem(name)}
    </>
  );
  const remoteMenu = (ref: string) => (
    <>
      {refMenu(ref)}
      <MenuSeparator />
      <MenuItem
        icon="trash"
        onClick={() =>
          ask({
            title: `Delete remote branch ${ref}?`,
            detail: `Runs git push ${ref.slice(0, ref.indexOf('/'))} --delete ${ref.slice(ref.indexOf('/') + 1)}.`,
            warning: 'The branch is gone from the remote for everyone who uses it.',
            action: 'Delete',
            run: () => run('delete-remote-branch', { ref }),
          })
        }
      >
        Delete Remote Branch...
      </MenuItem>
    </>
  );
  const branchMenu = (name: string, branch?: RefBranch) => (
    <>
      {refMenu(name)}
      <MenuSeparator />
      <SyncItems name={name} branch={branch} run={run} />
      <MenuSeparator />
      {current && (
        <MenuItem icon="git-merge" onClick={() => ask(mergeAsk(name, current, run))}>
          Merge into {current}
        </MenuItem>
      )}
      {current && (
        <MenuItem icon="git-pull-request" onClick={() => ask(rebaseAsk(current, name, run))}>
          Rebase {current} onto {name}
        </MenuItem>
      )}
      {renameItem(name)}
      <MenuItem icon="folder" onClick={() => ask(createWorktree(run, { branch: name }))}>
        Create Worktree...
      </MenuItem>
      <MenuItem icon="trash" onClick={() => ask(deleteBranchAsk(name, run, ask))}>
        Delete Branch...
      </MenuItem>
    </>
  );
  return { branchFrom, refMenu, currentMenu, remoteMenu, branchMenu };
}
