import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import type { GitFile, GitStatus } from '../../../shared/protocol';
import { errText } from '../../../shared/util';
import { setUi, useStore } from '../app/store';
import { postGit } from './fileApi';
import { Icon } from '../ui/Icon';
import { Button, Confirm, type ConfirmRequest, EmptyState, IconButton, Menu, MenuItem, MenuSeparator, TextField, Tooltip } from '../ui';
import { FileIcon } from './FileIcon';
import { refresh, useGit } from './gitStatus';
import { Findings, REVIEW_LOCAL } from '../ops/Findings';
import { clickOnKey, save, showChat, stored, usePoll } from '../ui/util';
import { askChat, insertText } from '../chat/chatActions';
import { CopyPathItems } from './CopyPathItems';
import { mentionOf } from './copyPathLogic';
import { Committed, useBranchDiff } from './Committed';
import { clickPick, discardAsk, keyOf, targets as targetsOf } from './changesLogic';
import { providerLabel } from '../../../shared/providers';
import { rowKey, viewedAfter } from '../../../shared/viewed';
import '../styles/features/changes.css';

type Run = (action: string, body: object) => Promise<boolean>;
const paths = (list: GitFile[]) => ({ paths: list.map((f) => f.path) });
const letterOf = (f: GitFile) => (f.status === '?' ? 'U' : f.status);
const STATUS: Record<string, string> = { M: 'Modified', A: 'Added', D: 'Deleted', R: 'Renamed', U: 'Untracked' };
const DRAFT_PROMPT = 'Propose a commit subject for the staged changes in this repo. Read them with `git diff --cached`. Reply with one imperative subject line under 50 characters, no trailing period, no body and nothing else.';

function Action({ icon, title, className, onClick }: { icon: string; title: string; className?: string; onClick: () => void }) {
  return (
    <IconButton icon={icon} small label={title} className={className} onClick={(e) => { e.stopPropagation(); onClick(); }} />
  );
}

function BranchBar({ status, onRefresh }: { status: GitStatus | null; onRefresh: () => void }) {
  return (
    <div className="scm-branch">
      <Icon name="git-branch" small />
      <span className="scm-branch-name">{status?.branch || 'No branch'}</span>
      {status && status.behind > 0 && <Tooltip text={`${status.behind} behind`}><span className="scm-ab">{status.behind}<Icon name="arrow-down" small /></span></Tooltip>}
      {status && status.ahead > 0 && <Tooltip text={`${status.ahead} ahead`}><span className="scm-ab">{status.ahead}<Icon name="arrow-up" small /></span></Tooltip>}
      <span className="spacer" />
      <Action icon="refresh" title="Refresh" onClick={onRefresh} />
    </div>
  );
}

function CommitBox({ branch, staged, onCommit }: { branch: string; staged: number; onCommit: (message: string) => Promise<boolean> }) {
  const [message, setMessage] = useState('');
  const label = useStore((s) => providerLabel(s.session.provider));
  const canCommit = staged > 0 && message.trim() !== '';
  const commit = async () => canCommit && (await onCommit(message)) && setMessage('');
  return (
    <div className="scm-commit">
      <TextField bare multiline
        value={message}
        rows={Math.min(6, message.split('\n').length)}
        aria-label="Commit message"
        placeholder={`Message (⌘Enter to commit${branch ? ` on ${branch}` : ''})`}
        spellCheck={false}
        onChange={(e) => setMessage(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void commit(); } }}
      />
      <div className="scm-commit-actions">
        <Button variant="primary" icon="check" disabled={!canCommit} title={staged ? 'Commit the staged changes' : 'Stage changes to commit them'} onClick={() => void commit()}>Commit</Button>
        <Button variant="quiet" icon="sparkle" className="scm-claude" disabled={staged === 0} title={staged ? 'Ask the agent in the chat for a commit subject' : 'Stage changes first'} onClick={() => askChat(DRAFT_PROMPT)}><span>Write message with {label}</span></Button>
      </div>
    </div>
  );
}

// The row's ⋯ menu, like Claude.app's per-file menu in its diff pane.
function RowMenu({ file, cwd, onOpen, viewed }: { file: GitFile; cwd: string; onOpen: () => void; viewed?: { on: boolean; toggle: () => void } }) {
  const more = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const attach = () => {
    close();
    showChat();
    insertText(`${mentionOf(file.path, cwd)} `);
  };
  return (
    <>
      <IconButton ref={more} icon="kebab-vertical" small label="More Actions" aria-haspopup="menu" aria-expanded={open} onClick={(e) => { e.stopPropagation(); setOpen(!open); }} />
      {open && (
        <Menu trigger={more} onClose={close}>
          <MenuItem icon="mention" onClick={attach}>Attach as context</MenuItem>
          <MenuItem icon="go-to-file" onClick={() => { close(); onOpen(); }}>Open file</MenuItem>
          {viewed && <MenuItem icon={viewed.on ? 'circle-large-outline' : 'pass'} onClick={() => { close(); viewed.toggle(); }}>{viewed.on ? 'Mark as not viewed' : 'Mark as viewed'}</MenuItem>}
          <MenuSeparator />
          <CopyPathItems path={file.path} cwd={cwd} onDone={close} />
        </Menu>
      )}
    </>
  );
}

type RowClick = (f: GitFile, e: MouseEvent) => void;
type Viewed = { is: (f: GitFile) => boolean; can: (f: GitFile) => boolean; toggle: (f: GitFile) => void };

// Mark as viewed, per folder; a row stays viewed while its blob is unchanged.
const VIEWED_KEY = 'agentview.viewedFiles';
const savedViewed = (cwd: string): Record<string, string> => stored<Record<string, Record<string, string>>>(VIEWED_KEY, {})[cwd] ?? {};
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
      save(VIEWED_KEY, { ...stored<Record<string, Record<string, string>>>(VIEWED_KEY, {}), [cwd]: next });
    },
  };
}

function FileRow({ file, selected, actions, viewed, onClick }: { file: GitFile; selected: boolean; actions: ReactNode; viewed: Viewed; onClick: RowClick }) {
  const name = file.path.split('/').pop()!;
  const dir = file.path.slice(0, -name.length - 1);
  const letter = letterOf(file);
  return (
    <Tooltip text={file.path}><div className={`scm-row s-${letter}${selected ? ' selected' : ''}${viewed.is(file) ? ' viewed' : ''}`} onMouseDown={(e) => (e.shiftKey || e.metaKey || e.ctrlKey) && e.preventDefault()} onClick={(e) => onClick(file, e)}>
      <FileIcon name={name} />
      <span className="scm-name" role="button" tabIndex={0} aria-label={`${file.path}, ${STATUS[letter] ?? letter}`} onKeyDown={clickOnKey}>{name}</span>
      {dir && <span className="scm-dir">{dir}</span>}
      <span className="scm-acts">{actions}</span>
      {viewed.can(file) && (
        <IconButton icon={viewed.is(file) ? 'pass-filled' : 'circle-large-outline'} small className="scm-viewed" label={viewed.is(file) ? 'Mark as not viewed' : 'Mark as viewed'} aria-pressed={viewed.is(file)} onClick={(e) => { e.stopPropagation(); viewed.toggle(file); }} />
      )}
      <Tooltip text={STATUS[letter]}><span className="scm-letter">{letter}</span></Tooltip>
    </div></Tooltip>
  );
}

function Section({ label, files, isSelected, actions, rowActions, viewed, onRowClick }: { label: string; files: GitFile[]; isSelected: (f: GitFile) => boolean; actions: ReactNode; rowActions: (f: GitFile) => ReactNode; viewed: Viewed; onRowClick: RowClick }) {
  const [open, setOpen] = useState(true);
  if (!files.length) return null;
  return (
    <>
      <div className="section-head" onClick={() => setOpen(!open)}>
        <Icon name={open ? 'chevron-down' : 'chevron-right'} small />
        <span className="label" role="button" tabIndex={0} aria-expanded={open} onKeyDown={clickOnKey}>{label}</span>
        <span className="scm-acts">{actions}</span>
        <span className="badge quiet">{files.length}</span>
      </div>
      {open && files.map((f) => <FileRow key={f.path} file={f} selected={isSelected(f)} actions={rowActions(f)} viewed={viewed} onClick={onRowClick} />)}
    </>
  );
}


const NOT_GIT = /not a git repository/i;

export function Changes() {
  const { status, error } = useGit();
  const openFile = useStore((s) => s.ui.openFile);
  const id = useStore((s) => s.session.id);
  const cwd = useStore((s) => s.session.cwd);
  const label = useStore((s) => providerLabel(s.session.provider));
  const [failed, setFailed] = useState('');
  const [ask, setAsk] = useState<ConfirmRequest | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const anchor = useRef<string | null>(null);
  const diff = useBranchDiff(cwd, id);
  const reload = diff.reload;
  const viewed = useViewed(cwd, status?.hashes ?? {});
  // ChangesBadge refreshes after each file change; this catches git commands run outside.
  usePoll(root, 30_000, () => void refresh(), [id]);

  const run: Run = async (action, body) => {
    setFailed('');
    try {
      await postGit(action, body);
      return true;
    } catch (err) {
      setFailed(errText(err));
      return false;
    } finally {
      setPicked(new Set());
      reload();
    }
  };

  const files = status?.files ?? [];
  const staged = files.filter((f) => f.staged);
  const changes = files.filter((f) => !f.staged);
  const open = (f: GitFile) => setUi({ openFile: f.path, follow: false });
  const isSelected = (f: GitFile) => (picked.size ? picked.has(keyOf(f)) : f.path === openFile);
  const viewedItem = (f: GitFile) => (viewed.can(f) ? { on: viewed.is(f), toggle: () => viewed.toggle(f) } : undefined);
  const targets = (f: GitFile, list: GitFile[]) => targetsOf(picked, f, list);

  const clickRow = (list: GitFile[]) => (f: GitFile, e: MouseEvent) => {
    const next = clickPick({ picked, anchor: anchor.current }, list, f, { shift: e.shiftKey, toggle: e.metaKey || e.ctrlKey }, openFile);
    anchor.current = next.anchor;
    setPicked(next.picked);
    if (next.open) open(f);
  };

  const discard = (list: GitFile[]) => setAsk({ ...discardAsk(list), run: () => run('discard', paths(list)) });

  return (
    <div className="scm" ref={root} onKeyDown={(e) => e.key === 'Escape' && picked.size > 0 && setPicked(new Set())}>
      <BranchBar status={status} onRefresh={reload} />
      {files.length > 0 && (
        <>
          <CommitBox branch={status?.branch ?? ''} staged={staged.length} onCommit={(message) => run('commit', { message })} />
          <div className="scm-commit-actions scm-review">
            <Button variant="quiet" icon="search" className="scm-claude" title={`${label} reviews the working tree, findings show below`} onClick={() => askChat(REVIEW_LOCAL)}><span>Review changes with {label}</span></Button>
          </div>
        </>
      )}
      {(failed || error) && (NOT_GIT.test(failed || error)
        ? <div className="scm-error muted">This folder is not a git repository.</div>
        : <div className="scm-error" role="alert">{failed || error}</div>)}
      <div className="scm-tree">
        <Section
          label="Staged changes"
          files={staged}
          isSelected={isSelected}
          viewed={viewed}
          onRowClick={clickRow(staged)}
          actions={<Action icon="remove" title="Unstage All Changes" onClick={() => run('unstage', paths(staged))} />}
          rowActions={(f) => (
            <>
              <Action icon="go-to-file" title="Open File" className="scm-open" onClick={() => open(f)} />
              <Action icon="remove" title="Unstage Changes" onClick={() => run('unstage', paths(targets(f, staged)))} />
              <RowMenu file={f} cwd={cwd} onOpen={() => open(f)} viewed={viewedItem(f)} />
            </>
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
              <Action icon="discard" title="Discard All Changes" onClick={() => discard(changes)} />
              <Action icon="add" title="Stage All Changes" onClick={() => run('stage', paths(changes))} />
            </>
          }
          rowActions={(f) => (
            <>
              <Action icon="go-to-file" title="Open File" className="scm-open" onClick={() => open(f)} />
              <Action icon="discard" title="Discard Changes" onClick={() => discard(targets(f, changes))} />
              <Action icon="add" title="Stage Changes" onClick={() => run('stage', paths(targets(f, changes)))} />
              <RowMenu file={f} cwd={cwd} onOpen={() => open(f)} viewed={viewedItem(f)} />
            </>
          )}
        />
        {status && !files.length && <EmptyState size="sm" title="No changes" />}
        {diff.branch && diff.shown && <Committed branch={diff.branch} current={status?.branch} onBase={diff.pickBase} {...diff.opts} />}
        <Findings target="local" />
      </div>
      {ask && <Confirm {...ask} onClose={() => setAsk(null)} />}
    </div>
  );
}
