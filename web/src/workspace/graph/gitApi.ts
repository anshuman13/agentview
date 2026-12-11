import type {
  GitBlame,
  GitCommitDetail,
  GitRefs,
  GitRevFile,
  GraphPage,
  GraphSearch,
  GraphStats,
} from '../../../../shared/protocol';
import { fetchJson } from '../../app/api';
import { api } from '../../app/store';

// The Source Control history routes (server/src/workspace/history/, docs/features/workspace.md).
const get = <T>(route: string, query: Record<string, string | number | undefined>) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined) q.set(k, String(v));
  return fetchJson<T>(api(`/api/git/${route}?${q}`));
};

export const PAGE = 200;

export const fetchGraph = (skip: number, limit = PAGE) => get<GraphPage>('graph', { skip, limit });
export const fetchStats = (hashes: string[]) => get<GraphStats>('stats', { hashes: hashes.join(',') });
export const fetchSearch = (q: string, skip: number, limit = PAGE) => get<GraphSearch>('search', { q, skip, limit });
export const fetchRefs = () => get<GitRefs>('refs', {});
export const fetchDetails = (hash: string) => get<GitCommitDetail>('details', { hash });
export const fetchRevFile = (rev: string, path: string) => get<GitRevFile>('file', { rev, path });
export const fetchBlame = (path: string) => get<GitBlame>('blame', { path });
