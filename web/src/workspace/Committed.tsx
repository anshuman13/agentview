import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { errText } from '../../../shared/util';
import { fetchBranchDiff, fetchBranches, fetchCommitDiff, type BranchDiff, type DiffFiles } from './fileApi';
import { Row } from '../ui/Row';
import { Icon } from '../ui/Icon';
import { IconButton } from '../ui/Button';
import { Files, splitDiff } from '../ui/DiffFiles';
import { Section as ListSection } from '../ui/Section';
import { QuickPick } from '../ui/QuickPick';
import { Menu, MenuItem, MenuSeparator } from '../ui/Menu';
import { ago, save, stored } from '../ui/util';
import { refresh } from './gitStatus';
import { HIDE_WS_KEY, SCOPE_KEY, type DiffScope } from './diffView';

// The branch each folder's Changes pane compares against, when not the default branch.
const BASES_KEY = 'agentview.compareBase';
const savedBase = (cwd: string): string | undefined => stored<Record<string, string>>(BASES_KEY, {})[cwd];
function saveBase(cwd: string, base: string | null) {
  const all = stored<Record<string, string>>(BASES_KEY, {});
  if (base) all[cwd] = base; else delete all[cwd];
  save(BASES_KEY, all);
}

// "Committed since <base>" opens a list of local and remote branches; the default branch clears the choice.
function BasePick({ base, onPick }: { base: string; onPick: (base: string | null) => void }) {
  const [at, setAt] = useState<DOMRect | null>(null);
  const [list, setList] = useState<{ branches: string[]; base: string } | null>(null);
  const open = (e: MouseEvent<HTMLButtonElement>) => {
    setAt(e.currentTarget.getBoundingClientRect());
    fetchBranches().then(setList, () => setList({ branches: [], base }));
  };
  return (
    <>
      <button type="button" className="scm-base" aria-haspopup="dialog" title="Compare against another branch" onClick={open}>
        Committed since {base}<Icon name="chevron-down" small />
      </button>
      {at && list && (
        <QuickPick
          anchor={at}
          title="Compare against"
          items={list.branches.map((b) => ({ value: b, label: b, detail: b === list.base ? 'default' : undefined }))}
          current={base}
          onPick={(b) => { setAt(null); onPick(b === list.base ? null : b); }}
          onClose={() => setAt(null)}
        />
      )}
    </>
  );
}

const patches = (d: DiffFiles) => (d.diff ? splitDiff(d.diff) : new Map(d.files.map((f) => [f.path, 'Diff too large to show'])));

// The ⋯ menu beside the Committed header, like Claude.app's diff pane menu.
export type DiffOpts = { hideWs: boolean; onHideWs: (on: boolean) => void; scope: DiffScope; onScope: (s: DiffScope) => void };
function DiffMenu({ onFold, hideWs, onHideWs, scope, onScope }: DiffOpts & { onFold: (open: boolean) => void }) {
  const more = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <IconButton ref={more} icon="ellipsis" small label="Diff options" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} />
      {open && (
        <Menu trigger={more} onClose={close}>
          <MenuItem icon={scope === 'all' ? 'check' : 'blank'} aria-checked={scope === 'all'} onClick={() => { close(); onScope('all'); }}>All changes</MenuItem>
          <MenuItem icon={scope === 'uncommitted' ? 'check' : 'blank'} aria-checked={scope === 'uncommitted'} onClick={() => { close(); onScope('uncommitted'); }}>Uncommitted changes</MenuItem>
          <MenuSeparator />
          <MenuItem icon="collapse-all" onClick={() => { close(); onFold(false); }}>Collapse all files</MenuItem>
          <MenuItem icon="expand-all" onClick={() => { close(); onFold(true); }}>Expand all files</MenuItem>
          <MenuSeparator />
          <MenuItem icon={hideWs ? 'check' : 'blank'} aria-checked={hideWs} onClick={() => { close(); onHideWs(!hideWs); }}>Hide whitespace changes</MenuItem>
        </Menu>
      )}
    </>
  );
}

// What the branch committed since it left the default branch, on the default branch itself what it has not pushed; rows expand to their patch.
// With more than one commit, a list above the files picks "All changes" or one commit, whose files are loaded on their own.
export function Committed({ branch, current, onBase, ...opts }: DiffOpts & { branch: BranchDiff; current?: string; onBase: (base: string | null) => void }) {
  const { hideWs } = opts;
  const commits = branch.commits ?? [];
  const [pick, setPick] = useState<string | null>(null);
  const [fold, setFold] = useState<{ open: boolean; n: number } | undefined>();
  const [one, setOne] = useState<{ hash: string; data: DiffFiles | null; error?: string } | null>(null);
  useEffect(() => {
    if (pick && !commits.some((c) => c.hash === pick)) setPick(null);
  }, [branch]);
  useEffect(() => {
    if (!pick) return setOne(null);
    let live = true;
    setOne({ hash: pick, data: null });
    fetchCommitDiff(pick, hideWs).then((data) => live && setOne({ hash: pick, data }), (err) => live && setOne({ hash: pick, data: null, error: errText(err) }));
    return () => { live = false; };
  }, [pick, hideWs]);
  const shown = pick ? (one?.data ?? null) : branch;
  const diffs = useMemo(() => (shown ? patches(shown) : new Map<string, string>()), [shown]);
  return (
    <>
      <ListSection label={branch.scope === 'uncommitted' ? 'Uncommitted changes' : current === branch.base ? 'Not pushed' : <BasePick base={branch.base} onPick={onBase} />} count={branch.files.length} action={<DiffMenu onFold={(open) => setFold({ open, n: (fold?.n ?? 0) + 1 })} {...opts} />} />
      {commits.length > 1 && (
        <div className="as-group scm-commits" aria-label="Commits">
          <Row title="All changes" lines={1} aria-current={!pick} trailing={<span className="muted">{commits.length} commits</span>} onClick={() => setPick(null)} />
          {commits.map((c) => (
            <Row key={c.hash} title={c.subject} lines={1} aria-current={pick === c.hash} trailing={<span className="muted scm-sha">{c.hash} · {ago(c.at)}</span>} onClick={() => setPick(pick === c.hash ? null : c.hash)} />
          ))}
        </div>
      )}
      <div className="as-group gh-group">
        {shown ? <Files key={pick ?? ''} files={shown.files} diffs={diffs} fold={fold} /> : one?.error ? <div className="scm-error" role="alert">{one.error}</div> : <div className="muted scm-loading">Loading…</div>}
      </div>
    </>
  );
}

// The committed diff below the tree: its base branch, scope and whitespace choice, per folder, and the loaded diff.
// Reload also refreshes the git status. A reply that lands after a newer request is dropped; a failed load keeps the diff shown.
export function useBranchDiff(cwd: string, id: string) {
  const [base, setBase] = useState(() => savedBase(cwd));
  const [hideWs, setHideWs] = useState(() => stored(HIDE_WS_KEY, false));
  const [scope, setScope] = useState<DiffScope>(() => stored(SCOPE_KEY, 'all'));
  const [branch, setBranch] = useState<BranchDiff | null>(null);
  const seq = useRef(0);
  const reload = () => {
    void refresh();
    const n = ++seq.current;
    fetchBranchDiff(base, hideWs, scope).then((b) => n === seq.current && setBranch(b), () => {});
  };
  useEffect(() => {
    setBase(savedBase(cwd));
  }, [cwd]);
  useEffect(() => {
    setBranch(null);
    reload();
  }, [id, base, hideWs, scope]);
  const opts: DiffOpts = {
    hideWs,
    onHideWs: (on) => { save(HIDE_WS_KEY, on); setHideWs(on); },
    scope,
    onScope: (s) => { save(SCOPE_KEY, s); setScope(s); },
  };
  const pickBase = (b: string | null) => {
    saveBase(cwd, b);
    setBase(b ?? undefined);
  };
  return { branch, reload, opts, pickBase, shown: !!branch && (branch.files.length > 0 || !!base || scope !== 'all') };
}
