import { useEffect, useRef, useState } from 'react';
import { MenuItem, MoreMenu, RowList, SearchBox, SectionHeader } from '../../ui';
import { RowGap, useRowSlice } from '../../ui/hooks/useRowSlice';
import { save, stored } from '../../ui/util';
import { CommitRow, WorkRow } from './GraphRow';
import { useGraph, useStats, type GraphState } from './useGraph';
import '../../styles/features/graph.css';

const STATS_KEY = 'agentview.graphChanges';
// The next page loads when the view comes within this many rows of the last loaded one.
const NEAR_END = 40;
const SEARCH_WAIT = 250;

// The search text once typing stops.
function useSettled(text: string) {
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const t = setTimeout(() => setSettled(text.trim()), text ? SEARCH_WAIT : 0);
    return () => clearTimeout(t);
  }, [text]);
  return settled;
}

// The load error, or "No commits match" for a search that found nothing.
function Notes({ list, searching }: { list: GraphState; searching: boolean }) {
  if (list.error)
    return (
      <div className="scm-error" role="alert">
        {list.error}
      </div>
    );
  return searching && list.loaded && !list.commits.length ? <div className="scm-note">No commits match</div> : null;
}

// "Commit graph" under Changes in Source Control: Working Changes, then every commit over all refs with its lanes,
// refs, author, subject, age and sha, paged and windowed. The search box swaps in matching commits without lanes,
// paged the same way; Esc or clearing it brings the graph back.
export function CommitGraph({ graph, reload, changed }: { graph: GraphState; reload: string; changed: number }) {
  const [query, setQuery] = useState('');
  const search = useSettled(query);
  const found = useGraph(search ? reload : '', search);
  const list = search ? found : graph;
  const [open, setOpen] = useState(true);
  const [menu, setMenu] = useState(false);
  const [showStats, setShowStats] = useState(() => stored(STATS_KEY, false));
  const [picked, setPicked] = useState<string | null>(null);
  const stats = useStats(list.commits, showStats);
  const box = useRef<HTMLDivElement>(null);
  const work = changed > 0 && !search ? 1 : 0;
  const count = work + list.commits.length;
  const slice = useRowSlice(box, open ? count : 0);
  const { next } = list;
  useEffect(() => {
    if (open && slice.to >= count - NEAR_END) next();
  }, [open, slice.to, count, next]);

  const toggleStats = () => {
    setMenu(false);
    setShowStats(!showStats);
    save(STATS_KEY, !showStats);
  };
  const ab = { ahead: graph.page?.ahead ?? 0, behind: graph.page?.behind ?? 0 };
  const rows = [];
  for (let i = slice.from; i < slice.to; i++) {
    if (i < work) {
      rows.push(<WorkRow key="work" count={changed} selected={picked === 'work'} onClick={() => setPicked('work')} />);
      continue;
    }
    const c = list.commits[i - work];
    rows.push(
      <CommitRow
        key={c.hash}
        commit={c}
        row={search ? undefined : graph.rows[i - work]}
        ab={ab}
        stat={stats[c.hash]}
        showStats={showStats}
        selected={picked === c.hash}
        onClick={() => setPicked(c.hash)}
      />,
    );
  }

  return (
    <section className="graph" aria-label="Commit graph">
      <SectionHeader
        label="Commit graph"
        open={open}
        onToggle={() => setOpen(!open)}
        actions={
          <MoreMenu open={menu} setOpen={setMenu}>
            <MenuItem icon={showStats ? 'check' : 'blank'} onClick={toggleStats}>
              Show Changes column
            </MenuItem>
          </MoreMenu>
        }
      />
      {open && (
        <>
          <div className="graph-search">
            <SearchBox value={query} onChange={setQuery} label="Search commits (author:, sha:, file:)" />
          </div>
          <Notes list={list} searching={!!search} />
          <div className="graph-scroll" ref={box}>
            <RowList label="Commit graph">
              <RowGap height={slice.before} />
              {rows}
              <RowGap height={slice.after} />
            </RowList>
          </div>
        </>
      )}
    </section>
  );
}
