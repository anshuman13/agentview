import { useEffect, useRef, useState } from 'react';
import { MenuItem, MoreMenu, RowList, SectionHeader } from '../../ui';
import { RowGap, useRowSlice } from '../../ui/hooks/useRowSlice';
import { save, stored } from '../../ui/util';
import { CommitRow, WorkRow } from './GraphRow';
import { useGraph, useStats } from './useGraph';
import '../../styles/features/graph.css';

const STATS_KEY = 'agentview.graphChanges';
// The next page loads when the view comes within this many rows of the last loaded one.
const NEAR_END = 40;

// "Commit graph" under Changes in Source Control: Working Changes, then every commit over all refs with its lanes,
// refs, author, subject, age and sha, paged and windowed. `reload` changes to load it again from the top.
export function CommitGraph({ reload, changed }: { reload: string; changed: number }) {
  const graph = useGraph(reload);
  const [open, setOpen] = useState(true);
  const [menu, setMenu] = useState(false);
  const [showStats, setShowStats] = useState(() => stored(STATS_KEY, false));
  const [picked, setPicked] = useState<string | null>(null);
  const stats = useStats(graph.commits, showStats);
  const box = useRef<HTMLDivElement>(null);
  const work = changed > 0 ? 1 : 0;
  const count = work + graph.commits.length;
  const slice = useRowSlice(box, open ? count : 0);
  const { next } = graph;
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
    const c = graph.commits[i - work];
    rows.push(
      <CommitRow
        key={c.hash}
        commit={c}
        row={graph.rows[i - work]}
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
      {open && graph.error && (
        <div className="scm-error" role="alert">
          {graph.error}
        </div>
      )}
      {open && (
        <div className="graph-scroll" ref={box}>
          <RowList label="Commit graph">
            <RowGap height={slice.before} />
            {rows}
            <RowGap height={slice.after} />
          </RowList>
        </div>
      )}
    </section>
  );
}
