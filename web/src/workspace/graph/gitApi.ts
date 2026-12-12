import type {
  BranchPr,
  GitBlame,
  GitCommit,
  GitCommitDetail,
  GitReflog,
  GitRun,
  GitRefs,
  GitRevFile,
  GitRevTree,
  GraphPage,
  GraphSearch,
  GraphStats,
} from '../../../../shared/protocol';
import { fetchJson } from '../../app/api';
import type { DiffFiles } from '../fileApi';
import { api } from '../../app/store';

// The Source Control history routes (server/src/workspace/history/, docs/features/workspace.md).
const get = <T>(route: string, query: Record<string, string | number | string[] | undefined>) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(query))
    for (const one of Array.isArray(v) ? v : v === undefined ? [] : [v]) q.append(k, String(one));
  return fetchJson<T>(api(`/api/git/${route}?${q}`));
};

export const PAGE = 200;

export const fetchGraph = (skip: number, scope?: string, hide?: string[], limit = PAGE) =>
  get<GraphPage>('graph', { skip, limit, scope, hide });
export const fetchStats = (hashes: string[]) => get<GraphStats>('stats', { hashes: hashes.join(',') });
export const fetchSearch = (q: string, skip: number, scope?: string, hide?: string[], limit = PAGE) =>
  get<GraphSearch>('search', { q, skip, limit, scope, hide });
export const fetchRefs = () => get<GitRefs>('refs', {});
export const fetchBranchPrs = () => get<BranchPr[]>('prs', {});
export const fetchDetails = (hash: string) => get<GitCommitDetail>('details', { hash });
export const fetchTree = (rev: string) => get<GitRevTree>('tree', { rev });
// A commit's changes as a patch; `work` the working tree against HEAD.
export const fetchPatch = (rev: string) => get<{ patch: string }>('patch', { rev }).then((r) => r.patch);

// The files a patch touches, from its `diff --git a/x b/y` lines.
export const patchFiles = (patch: string) => [
  ...new Set([...patch.matchAll(/^diff --git a\/.+? b\/(.+)$/gm)].map((m) => m[1])),
];
export const revBlobUrl = (rev: string, path: string) => api(`/api/git/blob?${new URLSearchParams({ rev, path })}`);
export const fetchRevFile = (rev: string, path: string) => get<GitRevFile>('file', { rev, path });
export const fetchBlame = (path: string, rev?: string, hideWs?: boolean) =>
  get<GitBlame>('blame', { path, rev, ws: hideWs ? '0' : undefined });
export const fetchFileLog = (path: string, lines: string | undefined, skip: number, limit = PAGE) =>
  get<GraphSearch>('log', { path, lines, skip, limit });
export type CompareMode = '2' | '3';
export const fetchCompare = (a: string, b: string, mode: CompareMode, hideWs: boolean) =>
  get<DiffFiles & { commits: GitCommit[]; from?: string }>('compare', { a, b, mode, ws: hideWs ? '0' : undefined });
export const fetchOutput = () => get<{ runs: GitRun[] }>('output', {});
// Stops a running git write; the run ends with "stopped" in its output.
export const stopOutput = (id: number) =>
  fetchJson<{ ok: true }>(api(`/api/git/output/stop?id=${id}`), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
export const fetchReflog = (skip: number) => get<GitReflog>('reflog', { skip });
