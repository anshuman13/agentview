import { commitStats, compareRefs, fileAt, graphPage, searchCommits } from './graph.js';

const READS: Record<string, (cwd: string, query: URLSearchParams) => Promise<unknown>> = {
  graph: graphPage,
  search: searchCommits,
  stats: commitStats,
  file: fileAt,
  compare: compareRefs,
};

// The Source Control history routes under /api/git/; undefined for a route this folder does not serve.
export function historyRoute(cwd: string, route: string, query: URLSearchParams) {
  return Object.hasOwn(READS, route) ? READS[route](cwd, query) : undefined;
}
