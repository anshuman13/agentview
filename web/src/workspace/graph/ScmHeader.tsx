import { type MutableRefObject, useEffect, useState } from 'react';
import type { GitOperation, GitRefs, GitStatus, GraphPage } from '../../../../shared/protocol';
import { errText } from '../../../../shared/util';
import {
  Banner,
  Button,
  Confirm,
  type ConfirmRequest,
  IconButton,
  MenuItem,
  MoreMenu,
  PageHeader,
  QuickPick,
  SplitButton,
  Tooltip,
  toast,
} from '../../ui';
import { postGit } from '../fileApi';
import type { CompareState } from '../compare/Compare';
import { useAutoFetch } from './autoFetch';
import { fetchRefs, patchFiles } from './gitApi';
import { GitOutput, RemoveLock, showGitOutput, StopGit, stoppedToast } from './GitOutput';
import { age } from './GraphRow';
import { useScmCommand } from '../changes/scmCommands';
import type { useStashRetry } from '../changes/StashRetry';

export const fetchedText = (at?: number) => {
  if (at === undefined) return 'Never fetched';
  const a = age(at);
  return a === 'now' ? 'Fetched just now' : `Fetched ${a} ago`;
};

// Local branches first, then remote ones; picking a remote branch checks out a tracking branch.
export function branchItems(refs: GitRefs) {
  return [
    ...refs.branches.map((b) => ({ value: b.name, label: b.name, detail: b.upstream ?? 'Local branch' })),
    ...refs.remotes.flatMap((r) =>
      r.branches.map((b) => ({ value: `${r.name}/${b.name}`, label: `${r.name}/${b.name}`, detail: 'Remote branch' })),
    ),
  ];
}

function BranchSwitch({
  branch,
  onCheckout,
  onError,
}: {
  branch: string;
  onCheckout: (ref: string) => void;
  onError: (error: string) => void;
}) {
  const [refs, setRefs] = useState<GitRefs | null>(null);
  const [anchor, setAnchor] = useState<DOMRect>();
  const open = (el?: HTMLElement) => {
    setAnchor(el?.getBoundingClientRect());
    fetchRefs().then(setRefs, (err) => onError(errText(err)));
  };
  useScmCommand('git:checkout', open);
  return (
    <>
      <Tooltip text="Switch branch">
        <Button
          variant="ghost"
          small
          icon="git-branch"
          className="scm-branch"
          aria-label={`Branch ${branch || 'none'}, switch branch`}
          onClick={(e) => open(e.currentTarget)}
        >
          {branch || 'No branch'}
        </Button>
      </Tooltip>
      {refs && (
        <QuickPick
          title="Switch branch"
          items={branchItems(refs)}
          current={branch}
          anchor={anchor}
          onPick={(ref) => {
            setRefs(null);
            if (ref !== branch) onCheckout(ref);
          }}
          onClose={() => setRefs(null)}
        />
      )}
    </>
  );
}

// A sync button and its count: Pull with the commits behind, Push with those ahead. Clicking the count shows those
// commits in Compare; it is disabled without an upstream.
function SyncButton({
  icon,
  label,
  count,
  busy,
  onClick,
  show,
  onShow,
}: {
  icon: string;
  label: string;
  count: number;
  busy: boolean;
  onClick: () => void;
  show: string;
  onShow?: () => void;
}) {
  return (
    <span className="scm-sync-pair">
      <Tooltip text={count ? `${label} (${count})` : label}>
        <Button variant="ghost" small icon={icon} loading={busy} aria-label={label} onClick={onClick} />
      </Tooltip>
      {count > 0 && (
        <Tooltip text={show}>
          <Button variant="ghost" small aria-label={show} disabled={!onShow} onClick={onShow}>
            {count}
          </Button>
        </Tooltip>
      )}
    </span>
  );
}

const OPERATION: Record<GitOperation, string> = {
  'cherry-pick': 'Cherry-pick',
  revert: 'Revert',
  merge: 'Merge',
  rebase: 'Rebase',
};

// A pull that cannot fast-forward because the branch and its upstream both have new commits.
export const diverged = (error: string) => /fast-forward|diverg/i.test(error);

// A push git refused because the upstream has commits the branch lacks, as after a rebase of a pushed branch.
export const pushRejected = (error: string) => /rejected|non-fast-forward|fetch first/i.test(error);

// A cherry-pick, revert, merge or rebase stopped on conflicts: Continue once the conflicted files are staged, Abort
// after a Confirm (it drops the resolution work); a rebase can also Skip the commit it stopped on.
function OperationBanner({
  op,
  onto,
  branch,
  pick,
  editing,
  busy,
  run,
}: {
  op: GitOperation;
  onto?: string;
  branch?: string;
  pick?: GraphPage['pick'];
  editing?: GraphPage['editing'];
  busy: string;
  run: (action: string) => Promise<unknown>;
}) {
  const [ask, setAsk] = useState(false);
  const name = OPERATION[op];
  const of = branch ?? (pick && `${pick.sha} ${pick.subject}`);
  return (
    <>
      <Banner
        look="warn"
        icon="git-merge"
        className="scm-banner scm-operation"
        action={
          <SplitButton
            label="Continue"
            icon="check"
            loading={busy.startsWith(`${op}-`)}
            title={`Stage the resolved files, then finish the ${name.toLowerCase()}`}
            menuLabel={`More ${name.toLowerCase()} actions`}
            onClick={() => void run(`${op}-continue`)}
            menu={(close) => (
              <>
                {op === 'rebase' && (
                  <MenuItem
                    icon="debug-step-over"
                    onClick={() => {
                      close();
                      void run('rebase-skip');
                    }}
                  >
                    Skip this commit
                  </MenuItem>
                )}
                <MenuItem
                  icon="close"
                  onClick={() => {
                    close();
                    setAsk(true);
                  }}
                >
                  Abort {name.toLowerCase()}
                </MenuItem>
              </>
            )}
          />
        }
      >
        {editing
          ? `Editing ${editing.sha} ${editing.subject}`
          : `${name}${of ? ` of ${of}` : ''}${onto ? ` onto ${onto}` : ''} in progress`}
      </Banner>
      {ask && (
        <Confirm
          title={`Abort the ${name.toLowerCase()}?`}
          detail={`The branch goes back to where it was before the ${name.toLowerCase()}.`}
          warning="Conflict resolutions made so far are lost."
          action="Abort"
          run={() => run(`${op}-abort`)}
          onClose={() => setAsk(false)}
        />
      )}
    </>
  );
}

// The clipboard's patch, applied with git apply --3way after a Confirm listing its files.
const applyPatch = async (run: (action: string, body: object) => Promise<boolean>): Promise<ConfirmRequest | null> => {
  const patch = await navigator.clipboard.readText().catch(() => '');
  const files = patchFiles(patch);
  if (!files.length) {
    toast('The clipboard holds no patch');
    return null;
  }
  return {
    title: 'Apply patch from clipboard?',
    detail: `It changes ${files.length === 1 ? '1 file' : `${files.length} files`}. A conflict leaves conflict markers to resolve under Changes.`,
    body: (
      <ul className="ex-replace-files">
        {files.map((f) => (
          <li key={f}>{f}</li>
        ))}
      </ul>
    ),
    action: 'Apply Patch',
    icon: 'diff',
    neutral: true,
    run: () => run('apply-patch', { patch }),
  };
};

// The header error banner's one action: Pull with rebase for a diverged pull, Force Push for a rejected push (each
// with the rest in its menu), Remove Lock File... for a stale index.lock, else Show Output.
function ErrorAction({
  error,
  failed,
  busy,
  run,
  onForce,
}: {
  error: string;
  failed: string;
  busy: string;
  run: (action: string) => Promise<unknown>;
  onForce: () => void;
}) {
  const output = (close: () => void) => (
    <MenuItem
      icon="output"
      onClick={() => {
        close();
        showGitOutput();
      }}
    >
      Show Output
    </MenuItem>
  );
  if (failed !== 'push' && diverged(error))
    return (
      <SplitButton
        label="Pull with rebase"
        icon="repo-pull"
        loading={busy.startsWith('pull-')}
        menuLabel="More pull actions"
        onClick={() => void run('pull-rebase')}
        menu={(close) => (
          <>
            <MenuItem
              icon="git-merge"
              onClick={() => {
                close();
                void run('pull-merge');
              }}
            >
              Pull with merge
            </MenuItem>
            {output(close)}
          </>
        )}
      />
    );
  if (failed === 'push' && pushRejected(error))
    return (
      <SplitButton
        label="Force Push (with lease)..."
        icon="repo-force-push"
        loading={busy === 'push-force'}
        menuLabel="More push actions"
        onClick={onForce}
        menu={output}
      />
    );
  const show = (
    <Button small icon="output" onClick={showGitOutput}>
      Show Output
    </Button>
  );
  return <RemoveLock error={error} run={run} other={show} />;
}

// While Push or Pull runs, a slow hook or remote can be followed in Git Output. A fetch shows only after 3s, so
// quick auto fetches do not flash a banner.
function SyncBusy({ busy }: { busy: string }) {
  const fetching = busy.startsWith('fetch');
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!fetching) return;
    const t = setTimeout(() => setSlow(true), 3000);
    return () => clearTimeout(t);
  }, [fetching]);
  const verb = fetching ? 'fetch' : busy.startsWith('push') ? 'push' : busy.startsWith('pull') ? 'pull' : '';
  if (!verb || (fetching && !slow)) return null;
  return (
    <Banner
      className="scm-banner"
      action={
        <>
          <StopGit verbs={[verb]} />
          <Button small icon="output" onClick={showGitOutput}>
            Show Output
          </Button>
        </>
      }
    >
      {{ fetch: 'Fetching...', push: 'Pushing...', pull: 'Pulling...' }[verb]}
    </Banner>
  );
}

function ScmMore({
  auto,
  run,
}: {
  auto: ReturnType<typeof useAutoFetch>;
  run: (action: string, body: object) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [ask, setAsk] = useState<ConfirmRequest | null>(null);
  return (
    <>
      <MoreMenu open={open} setOpen={setOpen} className="scm-more">
        <MenuItem
          icon={auto.on ? 'check' : 'blank'}
          onClick={() => {
            setOpen(false);
            auto.toggle();
          }}
        >
          Fetch Automatically
        </MenuItem>
        <MenuItem
          icon="diff"
          onClick={() => {
            setOpen(false);
            void applyPatch(run).then(setAsk);
          }}
        >
          Apply Patch from Clipboard...
        </MenuItem>
        <MenuItem
          icon="output"
          onClick={() => {
            setOpen(false);
            showGitOutput();
          }}
        >
          Show Git Output
        </MenuItem>
      </MoreMenu>
      {ask && <Confirm {...ask} onClose={() => setAsk(null)} />}
      <GitOutput />
    </>
  );
}

export type Publish = (sync: boolean) => Promise<void>;

// Commit & Push and Commit & Sync from the commit box: errors land in the header Banner with its usual offers. Sync
// skips the pull on a branch without an upstream, where push publishes it.
const publishWith =
  (run: (action: string) => Promise<boolean>, upstream: string | undefined): Publish =>
  async (sync) => {
    if (!sync || !upstream || (await run('pull'))) await run('push');
  };

// Source Control's header: the title and Refresh, then the branch switcher, last fetch, Fetch, Pull and Push. Pull
// only fast-forwards and Push never forces; a git error shows in a Banner until closed or the next action. A rejected
// Push offers Force Push (with lease) there, behind a Confirm. Fetch Automatically (More menu, kept) fetches while the
// window is focused once the last fetch is 5 minutes old, and stops after a failed one until the next manual Fetch.
export function ScmHeader({
  status,
  page,
  onRefresh,
  onCompare,
  blocked,
  publish,
}: {
  status: GitStatus | null;
  page: GraphPage | null;
  onRefresh: () => void;
  onCompare: (v: CompareState) => void;
  blocked?: ReturnType<typeof useStashRetry>;
  publish: MutableRefObject<Publish | null>;
}) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [failed, setFailed] = useState('');
  const [force, setForce] = useState(false);
  const run = async (action: string, body: object = {}) => {
    setBusy(action);
    setError('');
    try {
      await postGit(action, body);
      blocked?.note(action, body);
      return true;
    } catch (err) {
      const text = errText(err);
      if (blocked?.note(action, body, text) || stoppedToast(text)) return false;
      setError(text);
      setFailed(action);
      return false;
    } finally {
      setBusy('');
      onRefresh();
    }
  };
  publish.current = publishWith(run, page?.upstream);
  const fetched = fetchedText(page?.lastFetch);
  const up = page?.upstream;
  const auto = useAutoFetch(page?.lastFetch, busy !== '' || !page, () => run('fetch'));
  const fetchNow = () => {
    auto.reset();
    void run('fetch');
  };
  useScmCommand('git:fetch', fetchNow);
  useScmCommand('git:pull', () => void run('pull'));
  useScmCommand('git:push', () => void run('push'));
  return (
    <>
      <PageHeader
        title="Source control"
        actions={
          <>
            <IconButton icon="refresh" label="Refresh" onClick={onRefresh} />
            <ScmMore auto={auto} run={run} />
          </>
        }
      />
      {status && (
        <div className="scm-sync">
          <BranchSwitch
            branch={status.branch === '(detached)' ? (status.head ?? '').slice(0, 7) : status.branch}
            onCheckout={(ref) => void run('checkout', { ref })}
            onError={setError}
          />
          <span className="scm-fetched">{fetched}</span>
          <Tooltip text={`Fetch from all remotes. ${fetched}`}>
            <Button
              variant="ghost"
              small
              icon="repo-fetch"
              loading={busy === 'fetch'}
              aria-label="Fetch"
              onClick={fetchNow}
            />
          </Tooltip>
          <SyncButton
            icon="repo-pull"
            label="Pull"
            count={status.behind}
            busy={busy === 'pull'}
            onClick={() => void run('pull')}
            show="Show Incoming Commits"
            onShow={up ? () => onCompare({ a: 'HEAD', b: up, mode: '2' }) : undefined}
          />
          <SyncButton
            icon="repo-push"
            label="Push"
            count={status.ahead}
            busy={busy === 'push'}
            onClick={() => void run('push')}
            show="Show Outgoing Commits"
            onShow={up ? () => onCompare({ a: up, b: 'HEAD', mode: '2' }) : undefined}
          />
        </div>
      )}
      <SyncBusy busy={busy} />
      {page?.operation && (
        <OperationBanner
          op={page.operation}
          onto={page.onto}
          branch={page.branch}
          pick={page.pick}
          editing={page.editing}
          busy={busy}
          run={run}
        />
      )}
      {error && (
        <Banner
          look="err"
          className="scm-banner"
          onClose={() => setError('')}
          action={<ErrorAction error={error} failed={failed} busy={busy} run={run} onForce={() => setForce(true)} />}
        >
          {error}
        </Banner>
      )}
      {blocked?.banner}
      {force && (
        <Confirm
          title={`Force push ${status?.branch ?? 'this branch'}?`}
          detail={`${status?.branch ?? 'The branch'} overwrites ${page?.upstream ?? 'its upstream'}. Git refuses if ${page?.upstream ?? 'the upstream'} moved since the last fetch.`}
          warning="Commits on the remote branch that are not on yours are lost."
          action="Force Push"
          run={() => run('push-force')}
          onClose={() => setForce(false)}
        />
      )}
    </>
  );
}
