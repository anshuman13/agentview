import { useEffect, useRef, useState } from 'react';
import type { GraphCommit, GraphPage, GraphSearch } from '../../../../shared/protocol';
import { errText } from '../../../../shared/util';
import { createStore } from '../../ui/hooks/createStore';
import { save, stored } from '../../ui/util';
import { fetchFileLog, fetchGraph, fetchSearch, fetchStats } from './gitApi';
import { emptyLanes, layout, type LaneRow, type LaneState } from './lanes';
import type { Stat } from './GraphRow';

type Graph = {
  page: GraphPage | null;
  commits: GraphCommit[];
  rows: LaneRow[];
  lanes: LaneState;
  more: boolean;
  loaded: boolean;
  error: string;
};
const EMPTY: Graph = { page: null, commits: [], rows: [], lanes: emptyLanes(), more: false, loaded: false, error: '' };
const STATS_BATCH = 200;

export type GraphScope = 'all' | 'current' | 'local';
const SCOPE_KEY = 'agentview.graphScope';
// Which branches the graph and its search walk: all refs, HEAD and its upstream, or local branches.
export const graphScope = createStore<GraphScope>(stored(SCOPE_KEY, 'all'));
export const setGraphScope = (scope: GraphScope) => {
  save(SCOPE_KEY, scope);
  graphScope.set(scope);
};

// Where a list's pages come from when it is not the graph: a commit search, or a file's (or its lines') history.
type Source = { search?: string; path?: string; lines?: string };
type Loader = {
  key: string;
  fetch: ((skip: number) => Promise<GraphSearch>) | null;
  scope: GraphScope;
  busy: boolean;
  set: (g: Graph) => void;
};

const fetcherOf = ({ search, path, lines }: Source, scope: GraphScope) => {
  if (path) return (skip: number) => fetchFileLog(path, lines, skip);
  return search ? (skip: number) => fetchSearch(search, skip, scope) : null;
};

// Loads the page after `from`; an answer for an older key is dropped. Other lists keep `page` null and get no lanes.
async function loadPage(from: Graph, key: string, loader: Loader) {
  loader.busy = true;
  try {
    const skip = from.commits.length;
    const graphPage = loader.fetch ? null : await fetchGraph(skip, loader.scope);
    const page: GraphSearch = graphPage ?? (await loader.fetch?.(skip)) ?? { commits: [], more: false };
    if (key !== loader.key) return;
    const laid = loader.fetch ? { rows: [], state: from.lanes } : layout(from.lanes, page.commits);
    loader.set({
      page: from.page ?? graphPage,
      commits: [...from.commits, ...page.commits],
      rows: [...from.rows, ...laid.rows],
      lanes: laid.state,
      more: page.more,
      loaded: true,
      error: '',
    });
  } catch (err) {
    if (key === loader.key) loader.set({ ...from, error: errText(err) });
  } finally {
    if (key === loader.key) loader.busy = false;
  }
}

// The commit graph's pages, laid out as they arrive, or the pages of a commit search or file history; a new `key`
// or source reloads from the first page, and an empty `key` loads nothing.
export function useGraph(key: string, search = '', path = '', lines = '') {
  const [graph, setGraph] = useState<Graph>(EMPTY);
  const loader = useRef<Loader>({ key: '', fetch: null, scope: 'all', busy: false, set: setGraph });
  const scope = graphScope.use();
  const full = key && `${key}\n${search}\n${path}\n${lines}\n${path ? '' : scope}`;
  useEffect(() => {
    loader.current.key = full;
    loader.current.scope = scope;
    loader.current.fetch = fetcherOf({ search, path, lines: lines || undefined }, scope);
    loader.current.busy = false;
    if (!full) setGraph(EMPTY);
    else void loadPage(EMPTY, full, loader.current);
  }, [full, search, path, lines, scope]);
  const next = () => {
    if (!loader.current.busy && graph.more) void loadPage(graph, full, loader.current);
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

export type GraphState = ReturnType<typeof useGraph>;
