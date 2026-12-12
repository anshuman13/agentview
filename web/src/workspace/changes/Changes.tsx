import { useCallback, useEffect, useRef, useState, type MouseEvent, type KeyboardEvent, type ReactNode } from 'react';
import type { GitFile, GitStatus, GraphPage } from '../../../../shared/protocol';
import { errText } from '../../../../shared/util';
import { setUi, useCodeDir, useStore } from '../../app/store';
import { postGit } from '../fileApi';
import {
  Confirm,
  type ConfirmRequest,
  IconButton,
  ListRow,
  MenuItem,
  MenuSeparator,
  MoreMenu,
  Pane,
  RowList,
  SectionHeader,
  SplitButton,
  Switch,
  TextField,
  Tooltip,
} from '../../ui';
import { FileIcon } from '../files/FileIcon';
import { refresh, useGit } from './gitStatus';
import { Findings, REVIEW_LOCAL } from '../../ops/Findings';
import { readText, save, saveText, showChat, stored, usePoll } from '../../ui/util';
import { askChat, insertText } from '../../chat/chatActions';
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
import { fetchDetails } from '../graph/gitApi';
import { indexRev } from '../graph/RevisionFile';
import {
  clickPick,
  conflictSides,
  discardAsk,
  keyOf,
  recallStep,
  recallSubjects,
  targets as targetsOf,
} from './changesLogic';
import { providerLabel } from '../../../../shared/workspace/providers';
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
const DRAFT_PROMPT =
  'Propose a commit subject for the staged changes in this repo. Read them with `git diff --cached`. Reply with one imperative subject line under 50 characters, no trailing period, no body and nothing else.';

const headOf = (status: GitStatus | null | undefined, page: GraphPage | null | undefined) =>
  status?.head ?? page?.commits.find((c) => c.refs.some((r) => r.kind === 'head'))?.hash;

// HEAD is pushed once a remote branch has it, so it is left out of the page's `local`.
const isPushed = (head: string | undefined, page: GraphPage | null | undefined) =>
  !!head && !!page?.local && !page.local.includes(head);
// Commit & Push and Commit & Sync need an `origin`; the header runs the pull and push.
const publishVia = (publish: { current: Publish | null }, page: GraphPage | null | undefined): Publish | undefined =>
  page?.origin ? async (sync) => publish.current?.(sync) : undefined;

const subjectLength = (message: string) => message.split('\n')[0].length;

// A second row keeps the count clear of the sparkle button.
const messageRows = (message: string) =>
  Math.min(6, Math.max(subjectLength(message) > 50 ? 2 : 1, message.split('\n').length));

// The commit-msg hook refuses a subject over 50 characters.
function SubjectCount({ message }: { message: string }) {
  const n = subjectLength(message);
  return n > 50 ? <span className="scm-count">{n}/50</span> : null;
}

// ArrowUp in an empty or recalled box steps back through `subjects`, ArrowDown forward; typing ends recall.
function useRecall(subjects: string[], setMessage: (text: string) => void) {
  const at = useRef(-1);
  return (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const older = e.key === 'ArrowUp';
    if ((!older && e.key !== 'ArrowDown') || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const message = e.currentTarget.value;
    const index = message === '' ? -1 : subjects[at.current] === message ? at.current : null;
    const step = index === null ? null : recallStep(subjects, index, older);
    if (!step) return;
    e.preventDefault();
    at.current = step.index;
    setMessage(step.text);
  };
}

const DRAFT_KEY = 'agentview:scm-draft:';
// The typed message outlives the view: Source Control unmounts when another sidebar view opens.
function useDraft(cwd: string) {
  const key = DRAFT_KEY + cwd;
  const read = () => readText(key, true) ?? '';
  const [draft, setDraft] = useState(() => ({ key, text: read() }));
  const message = draft.key === key ? draft.text : read();
  const setMessage = useCallback(
    (next: string | ((m: string) => string)) =>
      setDraft((d) => {
        const text = typeof next === 'function' ? next(d.key === key ? d.text : (readText(key, true) ?? '')) : next;
        saveText(key, text || null, true);
        return { key, text };
      }),
    [key],
  );
  return [message, setMessage] as const;
}

// Amend prefills HEAD's message and may commit with nothing staged, to reword it.
function CommitBox({
  cwd,
  branch,
  changed,
  staged,
  unstaged,
  conflicts,
  head,
  prepared,
  pushed,
  recall,
  onStageAll,
  onCommit,
  onPublish,
  onAsk,
  onError,
}: {
  cwd: string;
  branch: string;
  changed: number;
  staged: number;
  unstaged: number;
  conflicts: number;
  head?: string;
  prepared?: string;
  pushed: boolean;
  recall: string[];
  onStageAll: () => Promise<boolean>;
  onCommit: (body: { message: string; amend?: boolean }) => Promise<boolean>;
  onPublish?: Publish;
  onAsk: (ask: ConfirmRequest) => void;
  onError: (text: string) => void;
}) {
  const [message, setMessage] = useDraft(cwd);
  const recallKey = useRecall(recall, setMessage);
  useEffect(() => {
    if (prepared) setMessage((m) => m || prepared);
  }, [prepared, setMessage]);
  const [amend, setAmend] = useState(false);
  const label = useStore((s) => providerLabel(s.session.provider));
  // With nothing staged, Commit offers to stage every change first, as VS Code's smart commit does.
  const stageAll = !amend && staged === 0 && unstaged > 0 && conflicts === 0;
  const canCommit = (amend || staged > 0 || stageAll) && message.trim() !== '';
  // Amending a pushed HEAD and pushing it would need a force push.
  const canPublish = canCommit && !!onPublish && !(amend && pushed);
  const commitNow = async (sync?: boolean) => {
    if (!(await onCommit(amend ? { message, amend } : { message }))) return;
    setMessage('');
    setAmend(false);
    if (sync !== undefined) await onPublish?.(sync);
  };
  const commit = async (sync?: boolean) => {
    if (!canCommit) return;
    if (!stageAll) return commitNow(sync);
    onAsk({
      title: 'Stage all changes?',
      detail: `Stage all ${unstaged} ${unstaged === 1 ? 'change' : 'changes'} and commit?`,
      action: 'Stage All & Commit',
      neutral: true,
      run: async () => {
        if (await onStageAll()) await commitNow(sync);
      },
    });
  };
  const box = useRef<HTMLTextAreaElement>(null);
  useScmCommand('git:commit', () => (canCommit ? void commit() : box.current?.focus()));
  const publishCommand = (sync: boolean) => () => (canPublish ? void commit(sync) : box.current?.focus());
  useScmCommand('git:commitPush', publishCommand(false));
  useScmCommand('git:commitSync', publishCommand(true));
  const [writing, setWriting] = useState(false);
  // Typed text is only replaced after the Confirm; the answer is checked against the box as it is when it comes back.
  const generate = async () => {
    if (writing) return;
    setWriting(true);
    onError('');
    try {
      const { message: text } = (await postGit('commit-message', amend ? { amend } : {})) as { message: string };
      if (!box.current?.value.trim()) return setMessage(text);
      onAsk({
        title: 'Replace message?',
        detail: `Replace the typed message with "${text}"?`,
        action: 'Replace',
        neutral: true,
        run: async () => setMessage(text),
      });
    } catch (err) {
      onError(errText(err));
    } finally {
      setWriting(false);
    }
  };
  useScmCommand('git:generateMessage', () => void generate());
  const toggleAmend = (on: boolean) => {
    setAmend(on);
    if (!on) return setMessage('');
    if (head)
      void fetchDetails(head).then(
        (d) => setMessage(d.message),
        () => undefined,
      );
  };
  if (changed === 0 && !head) return null;
  return (
    <div className="scm-commit">
      <div className="scm-message">
        <TextField
          bare
          multiline
          className="ui-text"
          ref={box}
          value={message}
          rows={messageRows(message)}
          aria-label="Commit message"
          placeholder={`Message (⌘Enter to ${amend ? 'amend' : 'commit'}${branch ? ` on ${branch}` : ''})`}
          spellCheck={false}
          onChange={(e) => setMessage(e.target.value)}
          onKeyDown={(e) => {
            recallKey(e);
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              void commit();
            }
          }}
        />
        <IconButton
          icon={writing ? 'loading' : 'sparkle'}
          spin={writing}
          className="scm-generate"
          label="Generate Commit Message"
          disabled={writing || changed === 0}
          onClick={() => void generate()}
        />
        <SubjectCount message={message} />
      </div>
      <Switch
        size="sm"
        label="Amend"
        checked={amend}
        disabled={!head}
        onChange={(e) => toggleAmend(e.target.checked)}
      />
      <SplitButton
        label={amend ? 'Amend' : 'Commit'}
        icon="check"
        disabled={!canCommit}
        title={
          amend
            ? 'Replace the last commit with this message and the staged changes'
            : staged
              ? 'Commit the staged changes'
              : 'Stage all changes and commit them'
        }
        onClick={() => void commit()}
        menu={(close) => (
          <>
            <MenuItem
              icon="repo-push"
              disabled={!canPublish}
              onClick={() => {
                close();
                void commit(false);
              }}
            >
              {amend ? 'Amend' : 'Commit'} & Push
            </MenuItem>
            <MenuItem
              icon="sync"
              disabled={!canPublish}
              onClick={() => {
                close();
                void commit(true);
              }}
            >
              {amend ? 'Amend' : 'Commit'} & Sync
            </MenuItem>
            <MenuSeparator />
            <MenuItem
              icon="sparkle"
              disabled={staged === 0}
              onClick={() => {
                close();
                askChat(DRAFT_PROMPT);
              }}
            >
              Write message with {label}
            </MenuItem>
            <MenuItem
              icon="search"
              onClick={() => {
                close();
                askChat(REVIEW_LOCAL);
              }}
            >
              Review changes with {label}
            </MenuItem>
          </>
        )}
      />
    </div>
  );
}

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
}: {
  label: string;
  files: GitFile[];
  isSelected: (f: GitFile) => boolean;
  actions: ReactNode;
  rowActions: (f: GitFile) => ReactNode;
  rowMenu: (f: GitFile) => ReactNode;
  viewed: Viewed;
  onRowClick: RowClick;
}) {
  const [open, setOpen] = useState(true);
  if (!files.length) return null;
  return (
    <>
      <SectionHeader label={label} count={files.length} open={open} onToggle={() => setOpen(!open)} actions={actions} />
      {open &&
        files.map((f) => (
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
      if (!blocked.note(action, body, text) && !onError?.(text)) setFailed(text);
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
      {(failed || error) &&
        (NOT_GIT.test(failed || error) ? (
          <div className="scm-note">This folder is not a git repository.</div>
        ) : (
          <div className="scm-error" role="alert">
            {failed || error}
          </div>
        ))}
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
