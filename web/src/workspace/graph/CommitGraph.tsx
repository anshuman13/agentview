import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { GitFile, GraphCommit, GraphRef } from '../../../../shared/protocol';
import {
  Confirm,
  type ConfirmRequest,
  IconButton,
  MenuItem,
  MenuSeparator,
  MoreMenu,
  RowList,
  SearchBox,
  SectionHeader,
  SegmentedControl,
  toast,
} from '../../ui';
import { RowGap, rowHeight, useRowSlice } from '../../ui/hooks/useRowSlice';
import { save, stored } from '../../ui/util';
import { CommitDetails, WorkDetails, openAllChanges, panelRows, useDetails } from './CommitDetails';
import { CommitMenuItems, copy, pushCount, restoreFile, rewritable, squashable, undoable } from './CommitMenu';
import { CommitRow, WorkRow } from './GraphRow';
import { StashMenuItems } from '../refs/RefLists';
import { refMenus } from '../refs/refMenus';
import { GraphMinimap } from './GraphMinimap';
import { fetchPatch } from './gitApi';
import { useBranchPrs } from './github';
import { useGraphKeys } from './graphKeys';
import { headHistory, nextMatch, panelOf, panelSlots, toggleSelected } from './panel';
import {
  type GraphScope,
  graphScope,
  setGraphScope,
  showHiddenRefs,
  useGraph,
  useHiddenRefs,
  useStats,
  type GraphState,
} from './useGraph';
import { useCodeDir } from '../../app/store';
import { commitToOpen, graphSearch } from '../blame/blameStore';
import '../../styles/features/graph.css';

const STATS_KEY = 'agentview.graphChanges';
const MINIMAP_KEY = 'agentview.graphMinimap';
const MODE_KEY = 'agentview.graphSearchMode';
type Mode = 'filter' | 'highlight';
const MODES = [
  { value: 'filter', label: 'Filter' },
  { value: 'highlight', label: 'Highlight' },
] as const;
const checked = (on: boolean) => (on ? 'check' : 'blank');
const SCOPES: [GraphScope, string][] = [
  ['all', 'All Branches'],
  ['current', 'Current Branch'],
  ['local', 'Local Branches'],
];
// The next page loads when the view comes within this many rows of the last loaded one.
const NEAR_END = 40;
const SEARCH_WAIT = 250;
const SEEK_MAX = 5000;
const HEAD = 'HEAD';
const scrollToRow = (el: HTMLElement | null, n: number) => {
  if (el) el.scrollTop = Math.max(0, n) * rowHeight(el);
};
const isSought = (c: GraphCommit, seek: string) =>
  seek === HEAD ? c.refs.some((r) => r.kind === 'head') : c.hash === seek;

type Run = (action: string, body: object) => Promise<boolean>;

// The search text once typing stops.
function useSettled(text: string) {
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const t = setTimeout(() => setSettled(text.trim()), text ? SEARCH_WAIT : 0);
    return () => clearTimeout(t);
  }, [text]);
  return settled;
}

// WebKit moves the box's scrollTop by itself when a render swaps the windowed rows and gaps above and below the view
// (to the top when the bottom gap goes, as it does next to a page load; `overflow-anchor: none` does not stop it).
// The position read in render, before the DOM changes, is put back once they are in.
function useKeptScroll(box: RefObject<HTMLElement | null>) {
  const before = useRef<number | null>(null);
  before.current = box.current?.scrollTop ?? null;
  useLayoutEffect(() => {
    const el = box.current;
    if (el && before.current !== null && el.scrollTop !== before.current) el.scrollTop = before.current;
  });
}

// The load error, or "No commits match" for a search that found nothing.
function Notes({ graph, found, searching }: { graph: GraphState; found: GraphState; searching: boolean }) {
  const list = searching ? found : graph;
  if (list.error)
    return (
      <div className="scm-error" role="alert">
        {list.error}
      </div>
    );
  return searching && list.loaded && !list.commits.length ? <div className="scm-note">No commits match</div> : null;
}

// Brings back the refs hidden from this repo's graph, shown only while some are.
function ShowHiddenItem({ close }: { close: () => void }) {
  const cwd = useCodeDir();
  const hidden = useHiddenRefs();
  if (!hidden.length) return null;
  return (
    <MenuItem
      icon="eye"
      onClick={() => {
        close();
        showHiddenRefs(cwd);
      }}
    >
      Show Hidden Refs ({hidden.length})
    </MenuItem>
  );
}

// The search box with the Filter/Highlight switch, and in Highlight the place among the matches with previous and next
// buttons; Enter and Shift+Enter step too.
function GraphSearch({
  query,
  setQuery,
  mode,
  setMode,
  list,
  at,
  jump,
}: {
  query: string;
  setQuery: (q: string) => void;
  mode: Mode;
  setMode: (m: Mode) => void;
  list: GraphState | null;
  at: number;
  jump: (dir: 1 | -1) => void;
}) {
  const n = list?.commits.length ?? 0;
  return (
    <div className="graph-search">
      <SearchBox
        value={query}
        onChange={setQuery}
        label="Search commits (author:, file:, change:, since:, before:, sha:)"
        onKeyDown={(e) => {
          if (!list || e.key !== 'Enter') return;
          e.preventDefault();
          jump(e.shiftKey ? -1 : 1);
        }}
      />
      <SegmentedControl label="Search mode" options={MODES} value={mode} onChange={setMode} />
      {list && (
        <>
          <span className="graph-search-count" aria-live="polite">
            {at >= 0 ? `${at + 1} of ` : ''}
            {n}
            {list.more ? '+' : ''}
          </span>
          <IconButton icon="arrow-up" label="Previous match" disabled={!n} onClick={() => jump(-1)} />
          <IconButton icon="arrow-down" label="Next match" disabled={!n} onClick={() => jump(1)} />
        </>
      )}
    </div>
  );
}

// The search mode, kept in local storage; Highlight applies only while there is a search.
function useSearchMode(search: string) {
  const [mode, setMode] = useState<Mode>(() => stored<Mode>(MODE_KEY, 'filter'));
  const highlight = !!search && mode === 'highlight';
  const pickMode = (m: Mode) => {
    setMode(m);
    save(MODE_KEY, m);
  };
  const filtering = !!search && !highlight;
  return { mode, pickMode, highlight, filtering, filtered: filtering ? search : '' };
}

// Highlight mode's matches (newest first), and the step to the next or previous one, which loads search pages near
// their end and hands the hash to `go`.
function useMatches(
  highlight: boolean,
  found: GraphState,
  rows: GraphCommit[],
  picked: string | null,
  go: (hash: string) => void,
) {
  const matches = highlight ? found.commits.map((c) => c.hash) : [];
  const jump = (dir: 1 | -1) => {
    const hash = nextMatch(matches, rows, picked, dir);
    if (!hash) return;
    if (found.more && matches.indexOf(hash) >= matches.length - 2) found.next();
    go(hash);
  };
  return { matches, jump, at: picked ? matches.indexOf(picked) : -1, shown: highlight ? found : null };
}

const markOf = (highlight: boolean, matches: string[], hash: string) =>
  highlight ? (matches.includes(hash) ? 'match' : 'dim') : undefined;

// "Commit graph" under Changes in Source Control: Working Changes, then every commit over the branches picked in Show (More menu) with its lanes,
// refs, author, subject, age and sha, paged and windowed. The search box swaps in matching commits without lanes,
// paged the same way; Esc or clearing it brings the graph back. A picked row opens its details below it, counted as
// `size` rows of the window so the rows under it keep their place.
export function CommitGraph({
  graph,
  reload,
  files,
  run,
  onCompare,
  onCompareWith,
  onCompareSelected,
}: {
  graph: GraphState;
  reload: string;
  files: GitFile[];
  run: Run;
  onCompare: (hash: string) => void;
  onCompareWith: (hash: string, worktree?: boolean) => void;
  onCompareSelected: (older: string, newer: string) => void;
}) {
  const [query, setQuery] = useState('');
  const search = useSettled(query);
  const found = useGraph(search ? reload : '', search);
  const { mode, pickMode, highlight, filtering, filtered } = useSearchMode(search);
  const list = filtering ? found : graph;
  const [open, setOpen] = useState(true);
  const [menu, setMenu] = useState(false);
  const [showStats, setShowStats] = useState(() => stored(STATS_KEY, false));
  const [showMap, setShowMap] = useState(() => stored(MINIMAP_KEY, false));
  const scope = graphScope.use();
  const [picked, setPicked] = useState<string | null>(null);
  // Commits added with Cmd/Ctrl+click or Shift+Up/Down, for Compare Selected and Cherry-Pick Selected.
  const [selected, setSelected] = useState<string[]>([]);
  const [ask, setAsk] = useState<ConfirmRequest | null>(null);
  const prs = useBranchPrs(reload);
  const [expanded, setExpanded] = useState(false);
  const details = useDetails(expanded && picked && picked !== 'work' ? picked : null);
  const stats = useStats(list.commits, showStats);
  const box = useRef<HTMLDivElement>(null);
  const work = files.length > 0 && !filtering ? 1 : 0;
  const panel = !expanded
    ? null
    : panelOf(picked, work, list.commits, panelRows(picked, files.length, details?.detail));
  const count = work + list.commits.length + (panel?.size ?? 0);
  useKeptScroll(box);
  const slice = useRowSlice(box, open ? count : 0);
  const { next } = list;
  useEffect(() => {
    if (open && slice.to >= count - NEAR_END) next();
  }, [open, slice.to, count, next]);

  // Open commit from the editor's blame or a ref row: shows the graph with the commit picked, loading pages until the
  // commit is in one (at most SEEK_MAX commits), then scrolls to it.
  const wanted = commitToOpen.use();
  const [seek, setSeek] = useState<string | null>(null);
  useEffect(() => {
    if (!wanted) return;
    commitToOpen.set(null);
    setQuery('');
    setOpen(true);
    setPicked(wanted);
    setExpanded(true);
    setSeek(wanted);
    box.current?.scrollIntoView({ block: 'nearest' });
  }, [wanted]);
  const showInGraph = (hash: string) => {
    setQuery('');
    setPicked(hash);
    setExpanded(true);
    setSeek(hash);
  };
  // A new filter search, or leaving one, starts the list at the top.
  const shown = useRef(filtered);
  useEffect(() => {
    if (shown.current === filtered || !box.current) return;
    shown.current = filtered;
    box.current.scrollTop = 0;
  }, [filtered]);
  const graphNext = graph.next;
  // Waits for a cleared search to settle, so its scroll to the top comes before the scroll to the commit. HEAD seeks
  // the commit carrying the head ref and picks it.
  useEffect(() => {
    if (!seek || filtering) return;
    const i = graph.commits.findIndex((c) => isSought(c, seek));
    if (i >= 0) {
      setSeek(null);
      if (seek === HEAD) {
        setPicked(graph.commits[i].hash);
        setExpanded(false);
        setSelected([]);
      }
      scrollToRow(box.current, i + work - 2);
    } else if (graph.more && !graph.error && graph.commits.length < SEEK_MAX) graphNext();
    else if (graph.loaded) {
      setSeek(null);
      toast(`${seek.slice(0, 7)} is not in the first ${SEEK_MAX} commits of the graph`);
    }
  }, [seek, filtering, graph.commits, graph.more, graph.error, graph.loaded, graphNext, work]);

  // A contributor row's author filter.
  const asked = graphSearch.use();
  useEffect(() => {
    if (asked === null) return;
    graphSearch.set(null);
    setQuery(asked);
    setOpen(true);
    box.current?.scrollIntoView({ block: 'nearest' });
  }, [asked]);

  const toggle = (key: string, on: boolean, set: (on: boolean) => void) => {
    setMenu(false);
    set(on);
    save(key, on);
  };
  const {
    matches,
    jump,
    at,
    shown: matchList,
  } = useMatches(highlight, found, graph.commits, picked, (hash) => {
    setPicked(hash);
    setExpanded(false);
    setSelected([]);
    setSeek(hash);
  });
  const move = (key: string) => {
    setPicked(key);
    setExpanded(false);
    setSelected([]);
  };
  const pick = (key: string, e?: { metaKey: boolean; ctrlKey: boolean }) => {
    if (e?.metaKey || e?.ctrlKey) {
      setSelected(toggleSelected(selected, picked, key));
      setPicked(key);
      setExpanded(false);
      return;
    }
    setSelected([]);
    setPicked(key);
    setExpanded(!(expanded && picked === key));
  };
  const keys = useGraphKeys({
    box,
    work,
    commits: list.commits,
    picked,
    expanded,
    selected,
    move,
    select: setSelected,
    expand: setExpanded,
  });
  // The selection in list order (newest first), and its commits (no merge or stash) off the current branch's history.
  const chosen = list.commits.filter((c) => selected.includes(c.hash));
  const onHead = headHistory(graph.commits);
  const pickable = chosen.filter((c) => c.parents.length < 2 && c.refs[0]?.kind !== 'stash' && !onHead.has(c.hash));
  // The commit menu's selection items, on a selected row while two or more are selected.
  const selectionItems = (hash: string) =>
    chosen.length < 2 || !selected.includes(hash)
      ? {}
      : {
          compareSelected: chosen.length === 2 ? () => onCompareSelected(chosen[1].hash, chosen[0].hash) : undefined,
          pickSelected: pickable.length > 1 ? pickable.map((p) => p.hash) : undefined,
          revertSelected: chosen.every((c) => onHead.has(c.hash)) ? chosen.map((c) => c.hash) : undefined,
          squashSelected: squashable(chosen, onHead, graph.page),
        };
  const current = graph.commits.flatMap((c) => c.refs).find((r) => r.kind === 'head' && r.name !== 'HEAD')?.name;
  // Rebase Current Branch onto Here: on a commit off the checked out branch's history.
  const rebaseBranch = (hash: string) => (onHead.has(hash) ? undefined : current);
  // Push to Here: on an unpushed commit of HEAD's first-parent line, when the branch has an upstream.
  const pushAt = (c: GraphCommit) => {
    const count = pushCount(c, graph.page);
    return count && graph.page?.upstream ? { count, upstream: graph.page.upstream } : undefined;
  };
  const isSelected = (hash: string) => picked === hash || selected.includes(hash);
  const ab = { ahead: graph.page?.ahead ?? 0, behind: graph.page?.behind ?? 0 };
  const labelMenu = labelMenuOf(current, run, setAsk, onCompareWith);
  const row = rowHeight(box.current);
  const { from, to, slots } = panelSlots(slice.from, slice.to, panel);
  const height = (panel?.size ?? 0) * row;
  const rows = slots.map((n) => {
    if (n === 'panel')
      return picked === 'work' ? (
        <WorkDetails key="details" files={files} height={height} />
      ) : (
        <CommitDetails
          key="details"
          got={details}
          height={height}
          restore={(hash, path) => setAsk(restoreFile(hash, path, run))}
          origin={graph.page?.origin}
          ask={setAsk}
        />
      );
    if (n < work)
      return (
        <WorkRow
          key="work"
          count={files.length}
          selected={picked === 'work'}
          onClick={() => pick('work')}
          menu={
            <>
              <MenuItem
                icon="diff"
                disabled={!files.length}
                onClick={() =>
                  openAllChanges(
                    [...new Set(files.map((f) => f.path))].map((path) => ({ path })),
                    setAsk,
                  )
                }
              >
                Open All Changes
              </MenuItem>
              <MenuSeparator />
              <MenuItem icon="copy" onClick={() => copy(fetchPatch('work'))}>
                Copy Changes (Patch)
              </MenuItem>
            </>
          }
        />
      );
    const c = list.commits[n - work];
    return (
      <CommitRow
        key={c.hash}
        commit={c}
        row={filtering ? undefined : graph.rows[n - work]}
        mark={markOf(highlight, matches, c.hash)}
        ab={ab}
        stat={stats[c.hash]}
        showStats={showStats}
        origin={graph.page?.origin}
        prs={prs}
        selected={isSelected(c.hash)}
        onClick={(e) => pick(c.hash, e)}
        labelMenu={labelMenu}
        menu={
          c.refs[0]?.kind === 'stash' ? (
            <StashMenuItems
              stash={{ ref: c.refs[0].name, hash: c.hash, subject: c.subject }}
              run={run}
              ask={setAsk}
              onCompare={onCompare}
            />
          ) : (
            <CommitMenuItems
              commit={c}
              origin={graph.page?.origin}
              run={run}
              ask={setAsk}
              onCompare={onCompare}
              onCompareWith={onCompareWith}
              undo={undoable(c, graph.page)}
              rewrite={rewritable(c, graph.page)}
              rebaseBranch={rebaseBranch(c.hash)}
              push={pushAt(c)}
              {...selectionItems(c.hash)}
              onShowInGraph={filtering ? () => showInGraph(c.hash) : undefined}
            />
          )
        }
      />
    );
  });

  return (
    <section className="graph" aria-label="Commit graph">
      <SectionHeader
        label="Commit graph"
        open={open}
        onToggle={() => setOpen(!open)}
        actions={
          <>
            {!filtering && (
              <IconButton
                icon="target"
                label="Jump to HEAD"
                onClick={() => {
                  setQuery('');
                  setOpen(true);
                  setSeek(HEAD);
                }}
              />
            )}
            <MoreMenu open={menu} setOpen={setMenu}>
              <MenuItem icon={checked(showStats)} onClick={() => toggle(STATS_KEY, !showStats, setShowStats)}>
                Show Changes column
              </MenuItem>
              <MenuItem icon={checked(showMap)} onClick={() => toggle(MINIMAP_KEY, !showMap, setShowMap)}>
                Show Minimap
              </MenuItem>
              <MenuSeparator />
              {SCOPES.map(([value, label]) => (
                <MenuItem
                  key={value}
                  icon={checked(scope === value)}
                  onClick={() => {
                    setMenu(false);
                    setGraphScope(value);
                  }}
                >
                  Show {label}
                </MenuItem>
              ))}
              <ShowHiddenItem close={() => setMenu(false)} />
              <MenuSeparator />
              <MenuItem
                icon="git-compare"
                onClick={() => {
                  setMenu(false);
                  onCompareWith('HEAD');
                }}
              >
                Compare References...
              </MenuItem>
            </MoreMenu>
          </>
        }
      />
      {open && (
        <>
          <GraphSearch
            query={query}
            setQuery={setQuery}
            mode={mode}
            setMode={pickMode}
            list={matchList}
            at={at}
            jump={jump}
          />
          <Notes graph={graph} found={found} searching={!!search} />
          <GraphMinimap
            on={showMap}
            searching={filtering}
            commits={graph.commits}
            box={box.current}
            row={row}
            work={work}
            panel={panel}
            onSeek={setSeek}
          />
          <div className="graph-scroll" ref={box} onKeyDownCapture={keys}>
            <RowList label="Commit graph">
              <RowGap height={from * row} />
              {rows}
              <RowGap height={(count - to) * row} />
            </RowList>
          </div>
        </>
      )}
      {ask && <Confirm key={ask.title} {...ask} onClose={() => setAsk(null)} />}
    </section>
  );
}

// A graph ref label's branch menu: the list's menu for a local or remote branch; the checked out one has no Merge,
// Rebase or Delete, and a detached HEAD or tag none.
function labelMenuOf(
  current: string | undefined,
  run: Run,
  ask: (r: ConfirmRequest) => void,
  onCompareWith: (ref: string, worktree?: boolean) => void,
) {
  const menus = refMenus({ run, ask, onCompareWith, current });
  return (r: GraphRef) => {
    if (r.kind === 'branch') return menus.branchMenu(r.name);
    if (r.kind === 'remote') return menus.remoteMenu(r.name);
    if (r.kind === 'head' && r.name !== 'HEAD') return menus.currentMenu(r.name);
    return null;
  };
}
