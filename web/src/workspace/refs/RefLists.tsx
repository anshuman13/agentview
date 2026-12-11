import { useEffect, useState, type ReactNode } from 'react';
import type { BranchPr, GitFile, GitRefs, RefBranch, RefRemote, RefStash } from '../../../../shared/protocol';
import { errText } from '../../../../shared/util';
import { newChat } from '../../app/newChat';
import { setUi } from '../../app/store';
import {
  Confirm,
  type ConfirmRequest,
  IconButton,
  ListRow,
  MenuItem,
  MenuSeparator,
  RowList,
  SectionHeader,
} from '../../ui';
import { commitToOpen, graphSearch } from '../blame/blameStore';
import { git } from '../changes/gitStatus';
import { FileIcon } from '../files/FileIcon';
import { copyPath } from '../graph/CommitDetails';
import { copy, createWorktree, deleteRemoteTag, deleteTag } from '../graph/CommitMenu';
import { fetchRefs } from '../graph/gitApi';
import { githubBranch, githubCompare, githubRepo, useBranchPrs } from '../graph/github';
import { HideRefItem, PrChip, age } from '../graph/GraphRow';

type Run = (action: string, body: object) => Promise<boolean>;
type Props = { reload: string; run: Run; onCompareWith: (ref: string, worktree?: boolean) => void };

function Fold({
  label,
  count,
  open: start = false,
  actions,
  children,
}: {
  label: string;
  count: number;
  open?: boolean;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(start);
  return (
    <>
      <SectionHeader label={label} count={count} open={open} onToggle={() => setOpen(!open)} actions={actions} />
      {open && (count ? children : <div className="scm-note">None</div>)}
    </>
  );
}

const arrows = (ahead: number, behind: number) =>
  ahead || behind ? (
    <span className="graph-ab">
      {ahead > 0 && `↑${ahead}`}
      {behind > 0 && `↓${behind}`}
    </span>
  ) : undefined;

const addRemote = (run: Run): ConfirmRequest => ({
  title: 'Add remote',
  detail: 'The remote is fetched once it is added.',
  action: 'Add Remote',
  icon: 'cloud',
  input: { value: '', placeholder: 'Name' },
  second: { value: '', placeholder: 'URL' },
  run: (name, url) => run('remote-add', { name, url }),
});

const removeRemote = (name: string, run: Run): ConfirmRequest => ({
  title: `Remove remote ${name}?`,
  detail: `Runs git remote remove ${name}; its remote branches leave the graph.`,
  warning: 'Branches that track it lose their upstream.',
  action: 'Remove',
  run: () => run('remote-remove', { name }),
});

type StashRef = { ref: string; hash: string; subject: string };

const dropStash = (stash: StashRef, run: Run): ConfirmRequest => ({
  title: `Drop ${stash.ref}?`,
  detail: `${stash.subject}. Its changes are gone once dropped.`,
  action: 'Drop',
  run: () => run('stash-drop', { ref: stash.ref }),
});

const branchFromStash = (stash: StashRef, run: Run): ConfirmRequest => ({
  title: `Create branch from ${stash.ref}`,
  detail: `${stash.subject}. The branch starts where the stash was made, gets its changes, and the stash is dropped.`,
  action: 'Create Branch',
  icon: 'git-branch',
  input: { value: '', placeholder: 'Branch name' },
  run: (name) => run('stash-branch', { name, ref: stash.ref }),
});

// A stash's ⋯ and right-click menu, in the Stashes list and on its graph row.
export function StashMenuItems({
  stash,
  run,
  ask,
  onCompare,
}: {
  stash: StashRef;
  run: Run;
  ask: (r: ConfirmRequest) => void;
  onCompare?: (hash: string) => void;
}) {
  const ref = { ref: stash.ref };
  return (
    <>
      <MenuItem icon="git-stash-apply" onClick={() => void run('stash-apply', ref)}>
        Apply Stash
      </MenuItem>
      <MenuItem icon="git-stash-pop" onClick={() => void run('stash-pop', ref)}>
        Pop Stash
      </MenuItem>
      <MenuItem icon="git-branch" onClick={() => ask(branchFromStash(stash, run))}>
        Create Branch from Stash...
      </MenuItem>
      <MenuItem icon="trash" onClick={() => ask(dropStash(stash, run))}>
        Drop Stash...
      </MenuItem>
      <MenuSeparator />
      <MenuItem icon="copy" onClick={() => copy(stash.hash)}>
        Copy SHA
      </MenuItem>
      {onCompare && (
        <MenuItem icon="git-compare" onClick={() => onCompare(stash.hash)}>
          Compare with HEAD
        </MenuItem>
      )}
    </>
  );
}

function StashRow({ stash, run, ask }: { stash: RefStash; run: Run; ask: (r: ConfirmRequest) => void }) {
  const [open, setOpen] = useState(false);
  const ref = { ref: stash.ref };
  return (
    <>
      <ListRow
        indent={1}
        expanded={open}
        onTwistie={() => setOpen(!open)}
        icon="git-stash"
        label={stash.subject}
        description={`${stash.ref} · ${age(stash.at)}`}
        tip={stash.subject}
        onClick={() => setOpen(!open)}
        actions={
          <>
            <IconButton icon="git-stash-apply" label="Apply Stash" onClick={() => run('stash-apply', ref)} />
            <IconButton icon="git-stash-pop" label="Pop Stash" onClick={() => run('stash-pop', ref)} />
            <IconButton icon="trash" label="Drop Stash..." onClick={() => ask(dropStash(stash, run))} />
          </>
        }
        menu={<StashMenuItems stash={stash} run={run} ask={ask} />}
      />
      {open && stash.files.map((f) => <StashFile key={f.path} stash={stash} file={f} run={run} ask={ask} />)}
    </>
  );
}

const restoreFromStash = (stash: StashRef, path: string, run: Run): ConfirmRequest => ({
  title: `Restore ${path} from ${stash.ref}?`,
  detail: 'The working copy of this file is replaced and the result is staged. Its uncommitted changes are lost.',
  action: 'Restore',
  run: () => run('stash-file', { ref: stash.ref, path }),
});

// A stashed file opens read-only against the stash's first parent; an untracked one lives in its third parent.
function StashFile({
  stash,
  file,
  run,
  ask,
}: {
  stash: RefStash;
  file: GitFile;
  run: Run;
  ask: (r: ConfirmRequest) => void;
}) {
  const name = file.path.slice(file.path.lastIndexOf('/') + 1);
  const untracked = file.status === '?';
  const hash = untracked ? `${stash.hash}^3` : stash.hash;
  const open = (work: boolean) =>
    setUi({
      openFile: file.path,
      openRev: {
        hash,
        path: file.path,
        base: work ? hash : untracked ? null : `${stash.hash}^1`,
        label: stash.ref,
        ...(work && { view: 'work' as const }),
      },
      follow: false,
    });
  // Ask first only when the working file has changes the restore would overwrite.
  const restore = () =>
    git.get().status?.files.some((f) => f.path === file.path)
      ? ask(restoreFromStash(stash, file.path, run))
      : void run('stash-file', { ref: stash.ref, path: file.path });
  return (
    <ListRow
      indent={2}
      icon={<FileIcon name={name} />}
      label={name}
      description={file.path.slice(0, -name.length - 1) || undefined}
      tip={file.path}
      trailing={<span className="scm-letter">{file.status}</span>}
      onClick={() => open(false)}
      menu={
        <>
          <MenuItem icon="diff" onClick={() => open(false)}>
            Open Changes
          </MenuItem>
          {file.status !== 'D' && (
            <MenuItem icon="git-compare" onClick={() => open(true)}>
              Open Changes with Working File
            </MenuItem>
          )}
          {file.status !== 'D' && (
            <MenuItem icon="discard" onClick={() => restore()}>
              Restore File from Stash
            </MenuItem>
          )}
          <MenuSeparator />
          <MenuItem icon="copy" onClick={() => void copyPath(file.path)}>
            Copy Path
          </MenuItem>
        </>
      }
    />
  );
}

// A branch tracking a GitHub origin: its page there, and a new pull request against origin's default branch.
// The head branch on origin a local branch tracks, or undefined.
const originHead = (b: RefBranch) => (b.upstream?.startsWith('origin/') && !b.gone ? b.upstream.slice(7) : undefined);

function GithubBranchItems({ branch, origin, pr }: { branch: RefBranch; origin?: RefRemote; pr?: BranchPr }) {
  const head = originHead(branch);
  if (!head || !origin || !githubRepo(origin.url)) return null;
  const open = (url?: string) => url && window.open(url, '_blank', 'noreferrer');
  return (
    <>
      <MenuSeparator />
      <MenuItem icon="github" onClick={() => open(githubBranch(origin.url, head))}>
        Open Branch on GitHub
      </MenuItem>
      {pr ? (
        <MenuItem icon="git-pull-request" onClick={() => open(pr.url)}>
          Open Pull Request #{pr.number}
        </MenuItem>
      ) : (
        <MenuItem icon="git-pull-request" onClick={() => open(githubCompare(origin.url, origin.head, head))}>
          Create Pull Request on GitHub
        </MenuItem>
      )}
    </>
  );
}

// Branches, Remotes, Tags, Stashes, Worktrees and Contributors below the graph, from one `/api/git/refs` call.
// A ref row opens its commit in the graph; a contributor filters the graph by author. Writes go through `run`.
export function RefLists({ reload, run, onCompareWith }: Props) {
  const [refs, setRefs] = useState<GitRefs | null>(null);
  const prs = useBranchPrs(reload);
  const [error, setError] = useState('');
  const [ask, setAsk] = useState<ConfirmRequest | null>(null);
  useEffect(() => {
    if (!reload) return;
    let live = true;
    fetchRefs().then(
      (r) => {
        if (!live) return;
        setRefs(r);
        setError('');
      },
      (err) => live && setError(errText(err)),
    );
    return () => {
      live = false;
    };
  }, [reload]);
  if (error)
    return (
      <div className="scm-error" role="alert">
        {error}
      </div>
    );
  if (!refs) return null;

  const checkout = (ref: string) => run('checkout', { ref });
  const branchFrom = (at: string) =>
    setAsk({
      title: `Create branch from ${at}`,
      detail: 'The new branch is checked out.',
      action: 'Create branch',
      icon: 'git-branch',
      input: { value: '', placeholder: 'Branch name' },
      run: (name) => run('create-branch', { name, at, checkout: true }),
    });
  const refMenu = (ref: string, detached = false) => (
    <>
      <MenuItem icon="check" onClick={() => checkout(ref)}>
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
  const current = refs.branches.find((b) => b.current)?.name;
  const origin = refs.remotes.find((r) => r.name === 'origin');
  const prOf = (b: RefBranch) => {
    const head = originHead(b);
    return head ? prs.find((p) => p.branch === head) : undefined;
  };
  const renameItem = (from: string) => (
    <MenuItem
      icon="edit"
      onClick={() =>
        setAsk({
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
  const remoteMenu = (ref: string) => (
    <>
      {refMenu(ref)}
      <HideRefItem kind="remote" name={ref} />
      <MenuSeparator />
      <MenuItem
        icon="trash"
        onClick={() =>
          setAsk({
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
  const branchMenu = (name: string) => (
    <>
      {refMenu(name)}
      <MenuSeparator />
      {current && (
        <MenuItem
          icon="git-merge"
          onClick={() =>
            setAsk({
              title: `Merge ${name} into ${current}?`,
              detail: 'A conflict stops the merge and lists the conflicted files under Changes.',
              action: 'Merge',
              icon: 'git-merge',
              neutral: true,
              run: () => run('merge', { ref: name }),
            })
          }
        >
          Merge into {current}
        </MenuItem>
      )}
      {current && (
        <MenuItem
          icon="git-pull-request"
          onClick={() =>
            setAsk({
              title: `Rebase ${current} onto ${name}?`,
              detail: `The commits on ${current} that ${name} lacks are replayed on top of it, with new hashes.`,
              warning: 'A branch already pushed then needs a force push, which Source Control never does.',
              action: 'Rebase',
              icon: 'git-pull-request',
              neutral: true,
              run: () => run('rebase', { ref: name }),
            })
          }
        >
          Rebase {current} onto {name}
        </MenuItem>
      )}
      {renameItem(name)}
      <MenuItem icon="folder" onClick={() => setAsk(createWorktree(run, { branch: name }))}>
        Create Worktree...
      </MenuItem>
      <MenuItem
        icon="trash"
        onClick={() =>
          setAsk({
            title: `Delete branch ${name}?`,
            detail: 'Git refuses a branch with commits not merged anywhere.',
            action: 'Delete',
            run: () => run('delete-branch', { name }),
          })
        }
      >
        Delete Branch...
      </MenuItem>
    </>
  );
  const checkoutButton = (ref: string, label = 'Checkout') => (
    <IconButton icon="check" label={label} onClick={() => checkout(ref)} />
  );

  return (
    <section className="graph graph-refs-lists" aria-label="References">
      <RowList label="References">
        <Fold
          label="Branches"
          count={refs.branches.length}
          open
          actions={<IconButton icon="add" label="Create Branch..." onClick={() => branchFrom('HEAD')} />}
        >
          {refs.branches.map((b) => (
            <ListRow
              key={b.name}
              indent={1}
              className={b.current ? 'graph-current' : undefined}
              icon={b.current ? 'check' : 'git-branch'}
              label={
                <>
                  {b.name} <PrChip pr={prOf(b)} />
                </>
              }
              description={b.gone ? `${b.upstream} (gone)` : b.upstream}
              trailing={arrows(b.ahead, b.behind)}
              aria-label={`Branch ${b.name}${b.current ? ', current' : ''}`}
              onClick={() => commitToOpen.set(b.hash)}
              actions={b.current ? undefined : checkoutButton(b.name)}
              menu={
                b.current ? (
                  <>
                    {refMenu(b.name)}
                    <MenuSeparator />
                    {renameItem(b.name)}
                    <GithubBranchItems branch={b} origin={origin} pr={prOf(b)} />
                  </>
                ) : (
                  <>
                    {branchMenu(b.name)}
                    <GithubBranchItems branch={b} origin={origin} pr={prOf(b)} />
                    <HideRefItem kind="branch" name={b.name} />
                  </>
                )
              }
            />
          ))}
        </Fold>
        <Fold
          label="Remotes"
          count={refs.remotes.length}
          actions={<IconButton icon="add" label="Add Remote..." onClick={() => setAsk(addRemote(run))} />}
        >
          {refs.remotes.map((r) => (
            <RemoteRows key={r.name} remote={r} run={run} refMenu={remoteMenu} ask={setAsk} />
          ))}
        </Fold>
        <Fold label="Tags" count={refs.tags.length}>
          {refs.tags.map((t) => (
            <ListRow
              key={t.name}
              indent={1}
              icon="tag"
              label={t.name}
              description={t.hash.slice(0, 7)}
              trailing={t.unpushed && <span className="graph-ab">not pushed</span>}
              onClick={() => commitToOpen.set(t.hash)}
              actions={checkoutButton(t.name, 'Checkout (Detached)')}
              menu={
                <>
                  {refMenu(t.name, true)}
                  <MenuSeparator />
                  <MenuItem icon="repo-push" onClick={() => void run('push-tag', { name: t.name })}>
                    Push Tag
                  </MenuItem>
                  <MenuItem icon="trash" onClick={() => setAsk(deleteTag(t.name, run))}>
                    Delete Tag...
                  </MenuItem>
                  {!t.unpushed && (
                    <MenuItem icon="trash" onClick={() => setAsk(deleteRemoteTag(t.name, run))}>
                      Delete Tag from origin...
                    </MenuItem>
                  )}
                  <HideRefItem kind="tag" name={t.name} />
                </>
              }
            />
          ))}
        </Fold>
        <Fold label="Stashes" count={refs.stashes.length}>
          {refs.stashes.map((s) => (
            <StashRow key={s.ref} stash={s} run={run} ask={setAsk} />
          ))}
        </Fold>
        <Fold
          label="Worktrees"
          count={refs.worktrees.length}
          actions={
            <IconButton
              icon="add"
              label="Create Worktree..."
              onClick={() => setAsk(createWorktree(run, { commit: 'HEAD' }))}
            />
          }
        >
          {refs.worktrees.map((w) => (
            <ListRow
              key={w.path}
              indent={1}
              icon={w.current ? 'check' : 'folder'}
              label={w.branch ?? `${w.hash.slice(0, 7)} (detached)`}
              description={w.path}
              tip={w.path}
              onClick={() => w.hash && commitToOpen.set(w.hash)}
              actions={
                w.current ? undefined : (
                  <IconButton icon="add" label="Open in New Chat" onClick={() => newChat({ cwd: w.path })} />
                )
              }
              menu={
                w.current || w === refs.worktrees[0] ? undefined : (
                  <MenuItem
                    icon="trash"
                    onClick={() =>
                      setAsk({
                        title: `Remove worktree ${w.path}?`,
                        detail: 'The folder is deleted. Git refuses a worktree with uncommitted changes.',
                        action: 'Remove',
                        run: () => run('worktree-remove', { path: w.path }),
                      })
                    }
                  >
                    Remove Worktree...
                  </MenuItem>
                )
              }
            />
          ))}
        </Fold>
        <Fold label="Contributors" count={refs.contributors.length}>
          {refs.contributors.map((c) => (
            <ListRow
              key={c.email}
              indent={1}
              icon="person"
              label={c.name}
              description={c.email}
              trailing={<span className="graph-count">{c.commits}</span>}
              tip={`Show commits by ${c.name}`}
              onClick={() => graphSearch.set(`author:${c.email}`)}
            />
          ))}
        </Fold>
      </RowList>
      {ask && <Confirm {...ask} onClose={() => setAsk(null)} />}
    </section>
  );
}

function RemoteRows({
  remote,
  run,
  refMenu,
  ask,
}: {
  remote: GitRefs['remotes'][number];
  run: Run;
  refMenu: (ref: string) => ReactNode;
  ask: (r: ConfirmRequest) => void;
}) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <ListRow
        indent={1}
        expanded={open}
        onTwistie={() => setOpen(!open)}
        icon="cloud"
        label={remote.name}
        description={remote.url}
        tip={remote.url}
        onClick={() => setOpen(!open)}
        menu={
          <>
            <MenuItem icon="repo-fetch" onClick={() => void run('fetch', { remote: remote.name })}>
              Fetch
            </MenuItem>
            <MenuSeparator />
            <MenuItem icon="trash" onClick={() => ask(removeRemote(remote.name, run))}>
              Remove Remote...
            </MenuItem>
          </>
        }
        actions={
          <IconButton
            icon="repo-fetch"
            label={`Fetch ${remote.name}`}
            onClick={() => run('fetch', { remote: remote.name })}
          />
        }
      />
      {open &&
        remote.branches.map((b) => {
          const ref = `${remote.name}/${b.name}`;
          return (
            <ListRow
              key={ref}
              indent={2}
              icon="git-branch"
              label={b.name}
              aria-label={`Remote branch ${ref}`}
              onClick={() => commitToOpen.set(b.hash)}
              actions={<IconButton icon="check" label="Checkout" onClick={() => run('checkout', { ref })} />}
              menu={refMenu(ref)}
            />
          );
        })}
    </>
  );
}
