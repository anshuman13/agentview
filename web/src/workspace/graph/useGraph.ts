import { useEffect, useRef, useState } from 'react';
import type { GraphCommit, GraphPage } from '../../../../shared/protocol';
import { errText } from '../../../../shared/util';
import { fetchGraph, fetchStats } from './gitApi';
import { emptyLanes, layout, type LaneRow, type LaneState } from './lanes';
import type { Stat } from './GraphRow';

type Graph = {
  page: GraphPage | null;
  commits: GraphCommit[];
  rows: LaneRow[];
  lanes: LaneState;
  more: boolean;
  error: string;
};
const EMPTY: Graph = { page: null, commits: [], rows: [], lanes: emptyLanes(), more: false, error: '' };
const STATS_BATCH = 200;

type Loader = { key: string; busy: boolean; set: (g: Graph) => void };

// Loads the page after `from`; an answer for an older key is dropped.
async function loadPage(from: Graph, key: string, loader: Loader) {
  loader.busy = true;
  try {
    const page = await fetchGraph(from.commits.length);
    if (key !== loader.key) return;
    const laid = layout(from.lanes, page.commits);
    loader.set({
      page: from.page ?? page,
      commits: [...from.commits, ...page.commits],
      rows: [...from.rows, ...laid.rows],
      lanes: laid.state,
      more: page.more,
      error: '',
    });
  } catch (err) {
    if (key === loader.key) loader.set({ ...from, error: errText(err) });
  } finally {
    if (key === loader.key) loader.busy = false;
  }
}

// The commit graph's pages, laid out as they arrive; a new `key` reloads from the first page.
export function useGraph(key: string) {
  const [graph, setGraph] = useState<Graph>(EMPTY);
  const loader = useRef<Loader>({ key: '', busy: false, set: setGraph });
  useEffect(() => {
    loader.current.key = key;
    loader.current.busy = false;
    void loadPage(EMPTY, key, loader.current);
  }, [key]);
  const next = () => {
    if (!loader.current.busy && graph.more) void loadPage(graph, key, loader.current);
  };
  return { ...graph, next };
}

// Lines added and deleted per commit, fetched in the background in batches once the column is on.
export function useStats(commits: GraphCommit[], on: boolean) {
  const [stats, setStats] = useState<Record<string, Stat>>({});
  const asked = useRef(new Set<string>());
  useEffect(() => {
    if (!on) return;
    const missing = commits.map((c) => c.hash).filter((h) => !asked.current.has(h));
    for (let i = 0; i < missing.length; i += STATS_BATCH) {
      const batch = missing.slice(i, i + STATS_BATCH);
      for (const h of batch) asked.current.add(h);
      fetchStats(batch).then(
        (got) => setStats((s) => ({ ...s, ...got })),
        () => {
          for (const h of batch) asked.current.delete(h);
        },
      );
    }
  }, [commits, on]);
  return stats;
}
