import { historyAction } from './actions.js';
import { blame, fileLog } from './blame.js';
import { commitDetail, revTree } from './commit.js';
import { commitMessage } from './commitMessage.js';
import { blobAt, commitStats, compareRefs, fileAt, graphPage, searchCommits } from './graph.js';
import { branchPrs } from '../../integrations/github.js';
import { gitOutput, stopGit } from './gitExec.js';
import { patchOf } from './patch.js';
import { gitRefs, reflog } from './refs.js';

const READS: Record<string, (cwd: string, query: URLSearchParams) => Promise<unknown>> = {
  graph: graphPage,
  search: searchCommits,
  stats: commitStats,
  file: fileAt,
  blob: blobAt,
  compare: compareRefs,
  refs: gitRefs,
  reflog,
  blame,
  details: commitDetail,
  tree: revTree,
  patch: patchOf,
  prs: branchPrs,
  output: async (cwd) => gitOutput(cwd),
};

// The Source Control history routes under /api/git/; undefined for a route this folder does not serve.
// `log` with a path is file or line history; without one it stays `gitRoute`'s commits-since list.
export function historyRoute(cwd: string, route: string, query: URLSearchParams, body: Record<string, unknown> | null) {
  if (body && route === 'output/stop') return Promise.resolve(stopGit(cwd, Number(query.get('id'))));
  if (body)
    return route === 'commit-message' ? commitMessage(cwd, body.amend === true) : historyAction(cwd, route, body);
  if (route === 'log') return query.get('path') ? fileLog(cwd, query) : undefined;
  return Object.hasOwn(READS, route) ? READS[route](cwd, query) : undefined;
}
