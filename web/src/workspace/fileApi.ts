import type { DevServer, GitCommit, SearchOptions, SearchReply } from '../../../shared/protocol';
import { api } from '../app/store';
import { apiUrl, fetchJson } from '../app/api';
import { diffPath, type DiffScope } from './changes/diffView';

// A PUT with the mtime of its read answers 409 when the file changed on disk since; force writes anyway. encoding
// reads or writes the file in that encoding instead of the one detected.
export const fileRequest = (
  path: string,
  init?: RequestInit,
  chat?: string,
  check: { mtime?: number; force?: boolean; encoding?: string } = {},
) => {
  const url = `/api/file?path=${encodeURIComponent(path)}${check.mtime ? `&mtime=${check.mtime}` : ''}${check.force ? '&force=1' : ''}${check.encoding ? `&encoding=${check.encoding}` : ''}`;
  return fetch(chat ? apiUrl(`${url}&chat=${encodeURIComponent(chat)}`) : api(url), init);
};

// The Explorer's file operations and the TypeScript import edits for a rename.
export const postFs = <T>(route: string, body: unknown) =>
  fetchJson<T>(api(route), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

export const readText = (path: string) =>
  fetchJson<{ content: string }>(api(`/api/file?path=${encodeURIComponent(path)}`)).then((r) => r.content);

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

// Fired after Replace All wrote files, so a shown file reads itself again.
export const FILES_CHANGED = 'av:files-changed';

export function searchFiles(q: string, o: SearchOptions = {}) {
  const p = new URLSearchParams({ q });
  if (o.caseSensitive) p.set('case', '1');
  if (o.wholeWord) p.set('word', '1');
  if (o.regex) p.set('regex', '1');
  if (o.include?.trim()) p.set('include', o.include);
  if (o.exclude?.trim()) p.set('exclude', o.exclude);
  return fetchJson<SearchReply>(api(`/api/search?${p}`));
}

export const fetchDevServers = () => fetchJson<DevServer[]>(api('/api/dev-servers'));
