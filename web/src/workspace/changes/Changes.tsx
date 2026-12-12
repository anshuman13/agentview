import { useEffect, useRef, useState, type MouseEvent, type KeyboardEvent, type ReactNode } from 'react';
import type { GitFile, GitStatus, GraphPage } from '../../../../shared/protocol';
import { errText } from '../../../../shared/util';
import { setUi, useCodeDir, useStore } from '../../app/store';
import { postGit } from '../fileApi';
import {
  Button,
  Confirm,
  type ConfirmRequest,
  IconButton,
  ListRow,
  MenuItem,
  MenuSeparator,
  MoreMenu,
  Pane,
  Pressable,
  ROW_CAP,
  RowList,
  SectionHeader,
  ShowMore,
  Tooltip,
} from '../../ui';
import { FileIcon } from '../files/FileIcon';
import { RemoveLock, showGitOutput, stoppedToast } from '../graph/GitOutput';
import { refresh, useGit } from './gitStatus';
import { Findings } from '../../ops/Findings';
import { save, showChat, stored, usePoll } from '../../ui/util';
import { insertText } from '../../chat/chatActions';
import { CopyPathItems } from '../files/CopyPathItems';
import { mentionOf } from '../files/copyPathLogic';
import { Committed, useBranchDiff } from './Committed';
import { Compare, type CompareState, WORKTREE } from '../compare/Compare';
import { CommitGraph } from '../graph/CommitGraph';
import { BrowsePick } from '../graph/CommitMenu';
import { UpstreamPick, branchFromAsk } from '../refs/refMenus';
import { useScmCommand } from './scmCommands';
import { useKeptStash } from './KeptStash';
import { useStashRetry } from './StashRetry';
import { History } from '../graph/History';
import { RefLists } from '../refs/RefLists';
import { type Publish, ScmHeader } from '../graph/ScmHeader';
import { StashDialog, type StashRequest } from '../refs/StashDialog';
import { useGraph } from '../graph/useGraph';
import { indexRev } from '../graph/RevisionFile';
import { clickPick, conflictSides, crowdedFolder, discardAsk, keyOf, targets as targetsOf } from './changesLogic';
import { CommitBox } from '../commit/CommitBox';
import { recallSubjects } from '../commit/commitLogic';
import { rowKey, viewedAfter } from '../../../../shared/chat/viewed';
import '../../styles/features/changes.css';

type Run = (action: string, body: object, onError?: (error: string) => boolean) => Promise<boolean>;
type Side = 'ours' | 'theirs';
const EDITED = /has edits beyond the conflict markers/;
const paths = (list: GitFile[]) => ({ paths: list.map((f) => f.path) });
const isUntracked = (f: GitFile) => f.status === '?';
const stashOf = (list: GitFile[]): StashRequest => ({
  ...paths(list),
  untracked: list.some(isUntracked),
});
const letterOf = (f: GitFile) => (f.conflict ? '!' : f.status === '?' ? 'U' : f.status);
const STATUS: Record<string, string> = {
  '!': 'Conflict',
  M: 'Modified',
  A: 'Added',
  D: 'Deleted',
  R: 'Renamed',
  U: 'Untracked',
};

const headOf = (status: GitStatus | null | undefined, page: GraphPage | null | undefined) =>
  status?.head ?? page?.commits.find((c) => c.refs.some((r) => r.kind === 'head'))?.hash;

// HEAD is pushed once a remote branch has it, so it is left out of the page's `local`.
const isPushed = (head: string | undefined, page: GraphPage | null | undefined) =>
  !!head && !!page?.local && !page.local.includes(head);
// Commit & Push and Commit & Sync need an `origin`; the header runs the pull and push.
const publishVia = (publish: { current: Publish | null }, page: GraphPage | null | undefined): Publish | undefined =>
  page?.origin ? async (sync) => publish.current?.(sync) : undefined;

// The row's ⋯ and right-click menu, like Claude.app's per-file menu in its diff pane. ListRow closes it on a pick.
function RowMenuItems({
  file,
  cwd,
  onOpen,
  onStash,
  onIgnore,
  onDiscard,
  onResolve,
  sides,
  viewed,
}: {
  file: GitFile;
  cwd: string;
  onOpen: () => void;
  onStash: () => void;
  onIgnore?: () => void;
  onDiscard?: () => void;
  onResolve?: (side: Side) => void;
  sides?: { ours: string; theirs: string };
  viewed?: { on: boolean; toggle: () => void };
}) {
  const attach = () => {
    showChat();
    insertText(`${mentionOf(file.path, cwd)} `);
  };
  return (
    <>
      <MenuItem icon="go-to-file" onClick={onOpen}>
        Open File
      </MenuItem>
      <MenuItem icon="mention" onClick={attach}>
        Attach as Context
      </MenuItem>
      {viewed && (
        <MenuItem icon={viewed.on ? 'circle-large-outline' : 'pass'} onClick={viewed.toggle}>
          {viewed.on ? 'Mark as Not Viewed' : 'Mark as Viewed'}
        </MenuItem>
      )}
      {onResolve && sides && (
        <>
          <MenuSeparator />
          <MenuItem icon="arrow-left" onClick={() => onResolve('ours')}>
            {sides?.ours}
          </MenuItem>
          <MenuItem icon="arrow-right" onClick={() => onResolve('theirs')}>
            {sides?.theirs}
          </MenuItem>
        </>
      )}
      <MenuSeparator />
      <CopyPathItems path={file.path} cwd={cwd} />
      <MenuSeparator />
      <MenuItem icon="git-stash" onClick={onStash}>
        Stash Changes...
      </MenuItem>
      {onIgnore && (
        <MenuItem icon="eye-closed" onClick={onIgnore}>
          Add to .gitignore
        </MenuItem>
      )}
      {onDiscard && (
        <>
          <MenuSeparator />
          <MenuItem icon="discard" danger onClick={onDiscard}>
            Discard Changes...
          </MenuItem>
        </>
      )}
    </>
  );
}

type RowClick = (f: GitFile, e: MouseEvent | KeyboardEvent) => void;
type Viewed = {
  is: (f: GitFile) => boolean;
  can: (f: GitFile) => boolean;
  toggle: (f: GitFile) => void;
};

// Mark as viewed, per folder; a row stays viewed while its blob is unchanged.
const VIEWED_KEY = 'agentview.viewedFiles';
const savedViewed = (cwd: string): Record<string, string> =>
  stored<Record<string, Record<string, string>>>(VIEWED_KEY, {})[cwd] ?? {};
function useViewed(cwd: string, hashes: Record<string, string>): Viewed {
  const [seen, setSeen] = useState(() => savedViewed(cwd));
  useEffect(() => {
    setSeen(savedViewed(cwd));
  }, [cwd]);
  const shown = viewedAfter(seen, hashes);
  return {
    is: (f) => rowKey(f) in shown,
    can: (f) => !!hashes[rowKey(f)],
    toggle: (f) => {
      const next = viewedAfter(seen, hashes, rowKey(f));
      setSeen(next);
      save(VIEWED_KEY, {
        ...stored<Record<string, Record<string, string>>>(VIEWED_KEY, {}),
        [cwd]: next,
      });
    },
  };
}

function FileRow({
  file,
  selected,
  actions,
  menu,
  viewed,
  onClick,
}: {
  file: GitFile;
  selected: boolean;
  actions: ReactNode;
  menu: ReactNode;
  viewed: boolean;
  onClick: RowClick;
}) {
  const name = file.path.slice(file.path.lastIndexOf('/') + 1);
  const dir = file.path.slice(0, -name.length - 1);
  const letter = letterOf(file);
  return (
    <ListRow
      className={`scm-file s-${file.conflict ? 'C' : letter}${viewed ? ' viewed' : ''}`}
      indent={2}
      icon={<FileIcon name={name} />}
      label={name}
      description={dir || undefined}
      tip={file.path}
      aria-label={`${file.path}, ${STATUS[letter] ?? letter}`}
      selected={selected}
      trailing={
        <Tooltip text={STATUS[letter]}>
          <span className="scm-letter">{letter}</span>
        </Tooltip>
      }
      actions={actions}
      menu={menu}
      onMouseDown={(e) => (e.shiftKey || e.metaKey || e.ctrlKey) && e.preventDefault()}
      onClick={(e) => onClick(file, e)}
    />
  );
}

function Section({
  label,
  files,
  isSelected,
  actions,
  rowActions,
  rowMenu,
  viewed,
  onRowClick,
  note,
}: {
  label: string;
  files: GitFile[];
  note?: ReactNode;
  isSelected: (f: GitFile) => boolean;
  actions: ReactNode;
  rowActions: (f: GitFile) => ReactNode;
  rowMenu: (f: GitFile) => ReactNode;
  viewed: Viewed;
  onRowClick: RowClick;
}) {
  const [open, setOpen] = useState(true);
  const [limit, setLimit] = useState(ROW_CAP);
  if (!files.length) return null;
  const more = files.length - limit;
  return (
    <>
      <SectionHeader label={label} count={files.length} open={open} onToggle={() => setOpen(!open)} actions={actions} />
      {open && note}
      {open &&
        files
          .slice(0, limit)
          .map((f) => (
            <FileRow
              key={keyOf(f)}
              file={f}
              selected={isSelected(f)}
              actions={rowActions(f)}
              menu={rowMenu(f)}
              viewed={viewed.is(f)}
              onClick={onRowClick}
            />
          ))}
      {open && more > 0 && (
        <div className="scm-note">
          <ShowMore more={more} onClick={() => setLimit(limit + ROW_CAP)} />
        </div>
      )}
    </>
  );
}

function StashMore({ label, onStash, onIgnore }: { label: string; onStash: () => void; onIgnore?: () => void }) {
  const [open, setOpen] = useState(false);
  const pick = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };
  return (
    <MoreMenu open={open} setOpen={setOpen}>
      <MenuItem icon="git-stash" onClick={pick(onStash)}>
        {label}
      </MenuItem>
      {onIgnore && (
        <MenuItem icon="eye-closed" onClick={pick(onIgnore)}>
          Add Untracked to .gitignore
        </MenuItem>
      )}
    </MoreMenu>
  );
}

const NOT_GIT = /not a git repository/i;

// A failed action's git error, with Show Output (and Remove Lock File... for a stale index.lock); a status error alone,
// or a folder outside git, has none.
function ScmError({
  failed,
  error,
  run,
}: {
  failed: string;
  error: string;
  run: (action: string) => Promise<unknown>;
}) {
  const text = failed || error;
  if (!text) return null;
  if (NOT_GIT.test(text)) return <div className="scm-note">This folder is not a git repository.</div>;
  return (
    <div className="scm-error" role="alert">
      {text}
      {failed && (
        <>
          {' '}
          <Pressable link onClick={showGitOutput}>
            Show Output
          </Pressable>{' '}
          <RemoveLock error={failed} run={run} link />
        </>
      )}
    </div>
  );
}

// Undo Commit's message refills an empty commit box; a commit clears it so a later undo of the same message fills again.
const undoneText = (action: string, res: unknown, was: string) =>
  action === 'undo-commit' ? ((res as { message?: string } | null)?.message ?? '') : action === 'commit' ? '' : was;
const prefill = (status: GitStatus | null | undefined, undone: string) => status?.prepared || undone;

export function Changes() {
  const { status, error } = useGit();
  const openFile = useStore((s) => s.ui.openFile);
  const indexShown = useStore((s) => s.ui.openRev?.hash === 'INDEX' && s.ui.openRev.path === s.ui.openFile);
  const id = useStore((s) => s.session.id);
  const cwd = useCodeDir();
  const [failed, setFailed] = useState('');
  const [ask, setAsk] = useState<ConfirmRequest | null>(null);
  const [stash, setStash] = useState<StashRequest | null>(null);
  const [undone, setUndone] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const anchor = useRef<string | null>(null);
  const diff = useBranchDiff(cwd, id);
  const publish = useRef<Publish | null>(null);
  const [loads, setLoads] = useState(0);
  const [compare, setCompare] = useState<CompareState | null>(null);
  const compareWith = (hash: string, worktree = false) =>
    setCompare(worktree ? { a: hash, b: WORKTREE, mode: '2' } : { a: 'HEAD', b: hash, mode: '2', pick: 'a' });
  const reload = () => {
    diff.reload();
    setLoads((n) => n + 1);
  };
  const graphKey = status ? `${id}|${status.branch}|${status.head}|${status.ahead}|${status.behind}|${loads}` : '';
  const graph = useGraph(graphKey);
  const head = headOf(status, graph.page);
  const viewed = useViewed(cwd, status?.hashes ?? {});
  // ChangesBadge refreshes after each file change; this catches git commands run outside.
  usePoll(root, 30_000, () => void refresh(), [id]);

  const run: Run = async (action, body, onError) => {
    setFailed('');
    try {
      const res = await postGit(action, body);
      setUndone((was) => undoneText(action, res, was));
      kept.note(action);
      blocked.note(action, body);
      return true;
    } catch (err) {
      const text = errText(err);
      kept.note(action, text);
      if (!blocked.note(action, body, text) && !stoppedToast(text) && !onError?.(text)) setFailed(text);
      return false;
    } finally {
      setPicked(new Set());
      reload();
    }
  };

  const files = status?.files ?? [];
  const staged = files.filter((f) => f.staged);
  const conflicts = files.filter((f) => f.conflict);
  const kept = useKeptStash(conflicts.length, (action, body) => run(action, body));
  const blocked = useStashRetry((action, body) => run(action, body));
  const changes = files.filter((f) => !f.staged && !f.conflict);
  // A staged row opens HEAD against the index; any other row the working file.
  const open = (f: GitFile) =>
    setUi({
      openFile: f.path,
      follow: false,
      ...(f.staged && { openRev: indexRev(f.path) }),
    });
  const isSelected = (f: GitFile) =>
    picked.size ? picked.has(keyOf(f)) : f.path === openFile && Boolean(f.staged) === indexShown;
  const viewedItem = (f: GitFile) => (viewed.can(f) ? { on: viewed.is(f), toggle: () => viewed.toggle(f) } : undefined);
  const targets = (f: GitFile, list: GitFile[]) => targetsOf(picked, f, list);

  const clickRow = (list: GitFile[]) => (f: GitFile, e: MouseEvent | KeyboardEvent) => {
    const next = clickPick(
      { picked, anchor: anchor.current },
      list,
      f,
      { shift: e.shiftKey, toggle: e.metaKey || e.ctrlKey },
      openFile,
    );
    anchor.current = next.anchor;
    setPicked(next.picked);
    if (next.open) open(f);
  };

  const discard = (list: GitFile[]) => setAsk({ ...discardAsk(list), run: () => run('discard', paths(list)) });
  const stashFiles = (list: GitFile[]) => setStash(stashOf(list));
  const untracked = changes.filter(isUntracked);
  const ignore = (list: GitFile[]) => run('ignore', paths(list));
  useScmCommand('git:stash', () => setStash({}));
  useScmCommand('git:branch', () => setAsk(branchFromAsk('HEAD', run)));
  // Take a conflicted file from one side; the server refuses a file edited by hand until the Confirm says so.
  const resolve = async (f: GitFile, side: Side) => {
    setFailed('');
    try {
      await postGit('resolve-file', { path: f.path, side });
    } catch (err) {
      const text = errText(err);
      if (!EDITED.test(text)) setFailed(text);
      else
        setAsk({
          title: `Replace ${f.path}?`,
          detail: 'The file has edits beyond the conflict markers. Taking one side whole drops them.',
          warning: 'This cannot be undone.',
          action: 'Replace',
          run: () => run('resolve-file', { path: f.path, side, force: true }),
        });
    } finally {
      reload();
    }
  };

  return (
    <Pane
      className="scm"
      bodyRef={root}
      header={
        <ScmHeader
          status={status}
          page={graph.page}
          onCompare={setCompare}
          blocked={blocked}
          publish={publish}
          onRefresh={() => {
            void refresh();
            reload();
          }}
        />
      }
      onKeyDown={(e) => e.key === 'Escape' && picked.size > 0 && setPicked(new Set())}
    >
      <CommitBox
        cwd={cwd}
        branch={status?.branch ?? ''}
        changed={files.length}
        staged={staged.length}
        unstaged={changes.length}
        conflicts={conflicts.length}
        head={head}
        prepared={prefill(status, undone)}
        pushed={isPushed(head, graph.page)}
        recall={recallSubjects(graph.page, head)}
        onStageAll={() => run('stage', paths(changes))}
        onCommit={(body) => run('commit', body)}
        onPublish={publishVia(publish, graph.page)}
        onAsk={setAsk}
        onError={setFailed}
      />
      <ScmError failed={failed} error={error} run={(action) => run(action, {})} />
      {kept.banner}
      <RowList label="Source control" className="scm-tree">
        <Section
          label="Merge changes"
          files={conflicts}
          isSelected={isSelected}
          viewed={viewed}
          onRowClick={clickRow(conflicts)}
          actions={
            <IconButton icon="check-all" label="Mark All Resolved" onClick={() => run('stage', paths(conflicts))} />
          }
          rowActions={(f) => (
            <IconButton icon="check" label="Mark Resolved" onClick={() => run('stage', paths(targets(f, conflicts)))} />
          )}
          rowMenu={(f) => (
            <RowMenuItems
              file={f}
              cwd={cwd}
              onOpen={() => open(f)}
              onStash={() => stashFiles(targets(f, conflicts))}
              onResolve={(side) => void resolve(f, side)}
              sides={conflictSides(graph.page)}
              viewed={viewedItem(f)}
            />
          )}
        />
        <Section
          label="Staged changes"
          files={staged}
          isSelected={isSelected}
          viewed={viewed}
          onRowClick={clickRow(staged)}
          actions={
            <>
              <IconButton icon="remove" label="Unstage All Changes" onClick={() => run('unstage', paths(staged))} />
              <StashMore label="Stash Staged Changes..." onStash={() => setStash({ staged: true })} />
            </>
          }
          rowActions={(f) => (
            <IconButton
              icon="remove"
              label="Unstage Changes"
              onClick={() => run('unstage', paths(targets(f, staged)))}
            />
          )}
          rowMenu={(f) => (
            <RowMenuItems
              file={f}
              cwd={cwd}
              onOpen={() => open(f)}
              onStash={() => stashFiles(targets(f, staged))}
              viewed={viewedItem(f)}
            />
          )}
        />
        <Section
          label="Changes"
          files={changes}
          isSelected={isSelected}
          viewed={viewed}
          onRowClick={clickRow(changes)}
          note={
            <IgnoreFolder folder={crowdedFolder(changes)} onIgnore={(folder) => run('ignore', { paths: [folder] })} />
          }
          actions={
            <>
              <IconButton icon="discard" label="Discard All Changes" onClick={() => discard(changes)} />
              <IconButton icon="add" label="Stage All Changes" onClick={() => run('stage', paths(changes))} />
              <StashMore
                label="Stash Changes..."
                onStash={() => setStash({})}
                onIgnore={untracked.length ? () => ignore(untracked) : undefined}
              />
            </>
          }
          rowActions={(f) => (
            <IconButton icon="add" label="Stage Changes" onClick={() => run('stage', paths(targets(f, changes)))} />
          )}
          rowMenu={(f) => (
            <RowMenuItems
              file={f}
              cwd={cwd}
              onOpen={() => open(f)}
              onStash={() => stashFiles(targets(f, changes))}
              onIgnore={f.status === '?' ? () => ignore(targets(f, changes).filter(isUntracked)) : undefined}
              onDiscard={() => discard(targets(f, changes))}
              viewed={viewedItem(f)}
            />
          )}
        />
        {status && !files.length && <div className="scm-note">No changes</div>}
        {diff.branch && diff.shown && (
          <Committed branch={diff.branch} current={status?.branch} onBase={diff.pickBase} {...diff.opts} />
        )}
      </RowList>
      {status && (
        <CommitGraph
          graph={graph}
          reload={graphKey}
          files={files}
          run={run}
          onCompare={(hash) => diff.pickBase(hash)}
          onCompareWith={compareWith}
          onCompareSelected={(a, b) => setCompare({ a, b, mode: '2' })}
        />
      )}
      <Compare value={compare} onChange={setCompare} onClose={() => setCompare(null)} />
      {status && (
        <>
          <History
            openFile={openFile}
            reload={graphKey}
            origin={graph.page?.origin}
            run={run}
            onCompare={(hash) => diff.pickBase(hash)}
            onCompareWith={compareWith}
          />
          <RefLists
            reload={graphKey}
            run={run}
            onCompareWith={compareWith}
            loaded={graph.commits}
            originUrl={graph.page?.origin}
          />
        </>
      )}
      <Findings target="local" />
      {ask && <Confirm {...ask} onClose={() => setAsk(null)} />}
      <StashDialog request={stash} run={run} onClose={() => setStash(null)} />
      <BrowsePick />
      <UpstreamPick />
    </Pane>
  );
}

function IgnoreFolder({ folder, onIgnore }: { folder?: string; onIgnore: (folder: string) => void }) {
  if (!folder) return null;
  return (
    <div className="scm-note">
      Most new files are in {folder}{' '}
      <Button variant="ghost" small onClick={() => onIgnore(folder)}>
        Add folder to .gitignore
      </Button>
    </div>
  );
}
