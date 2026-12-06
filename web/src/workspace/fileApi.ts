import type { GitCommit } from '../../../shared/protocol';
import { api } from '../app/store';
import { apiUrl, fetchJson } from '../app/api';
import { diffPath, type DiffScope } from './changes/diffView';

// A PUT with the mtime of its read answers 409 when the file changed on disk since; force writes anyway.
export const fileRequest = (
  path: string,
  init?: RequestInit,
  chat?: string,
  check: { mtime?: number; force?: boolean } = {},
) => {
  const url = `/api/file?path=${encodeURIComponent(path)}${check.mtime ? `&mtime=${check.mtime}` : ''}${check.force ? '&force=1' : ''}`;
  return fetch(chat ? apiUrl(`${url}&chat=${encodeURIComponent(chat)}`) : api(url), init);
};

export const listFiles = () => fetch(api('/api/files')).then((r) => r.json());

export const listDir = (path: string) => fetch(api(`/api/dir?path=${encodeURIComponent(path)}`));

export const fetchGitStatus = () => fetch(api('/api/git/status'));

export type DiffFiles = { files: { path: string; additions: number; deletions: number }[]; diff: string };

export type BranchDiff = DiffFiles & { base: string; scope?: DiffScope; commits?: GitCommit[] };

export const fetchBranchDiff = (base?: string, hideWs = false, scope: DiffScope = 'all') =>
  fetchJson<BranchDiff>(api(diffPath('branch', { base, scope: scope === 'all' ? undefined : scope }, hideWs)));

export const fetchBranches = () => fetchJson<{ branches: string[]; base: string }>(api('/api/git/branches'));

export const fetchCommitDiff = (hash: string, hideWs = false) =>
  fetchJson<DiffFiles>(api(diffPath('show', { hash }, hideWs)));

export const postGit = (action: string, body: unknown) =>
  fetchJson(api(`/api/git/${action}`), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

export const isDocPath = (path: string) => /\.(md|markdown|mdx)$/i.test(path);

export type SketchFile = { name: string; path: string; mtime: number };

export const fetchSketches = () => fetchJson<SketchFile[]>(api('/api/sketches'));

export const readSketch = (path: string) =>
  fetchJson<{ content: string; binary?: boolean }>(api(`/api/file?path=${encodeURIComponent(path)}`));

export const renameSketch = (name: string, to: string) =>
  fetchJson<SketchFile>(api(`/api/sketches/rename?name=${encodeURIComponent(name)}&to=${encodeURIComponent(to)}`), {
    method: 'POST',
  });

export const deleteSketch = (name: string) =>
  fetchJson(api(`/api/sketches?name=${encodeURIComponent(name)}`), { method: 'DELETE' });

// Saves the sketch's HTML through the browser's download.
export async function downloadSketch(file: SketchFile) {
  const { content } = await readSketch(file.path);
  const url = URL.createObjectURL(new Blob([content], { type: 'text/html' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export type SearchHit = { path: string; line: number; text: string };

export const searchFiles = (q: string) =>
  fetchJson<{ hits: SearchHit[]; more: boolean }>(api(`/api/search?q=${encodeURIComponent(q)}`));

export type DevServer = { port: number; pid: number; name: string; cwd: string; startedAt: number };

export const fetchDevServers = () => fetchJson<DevServer[]>(api('/api/dev-servers'));
