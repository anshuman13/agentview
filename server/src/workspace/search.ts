import { stat } from 'node:fs/promises';
import path from 'node:path';
import type { FilePlaces, PlacesReply, SearchHit, SearchOptions, SearchReply } from '../../../shared/protocol.js';
import { matchRanges, searchRegex } from '../../../shared/text/searchQuery.js';
import { errText } from '../../../shared/util.js';
import { safeGit } from './git.js';

const MAX_HITS = 200;
const MAX_HIT_TEXT = 300;
// What stays before a match that is past that, so the text holds it.
const BEFORE_HIT = 40;

// "files to include/exclude" as git pathspecs: comma separated globs, a bare name matches at any depth, a path with a
// slash from the folder's root, and each one also matches everything under it.
export function globSpecs(list: string | undefined, exclude: boolean): string[] {
  const magic = exclude ? ':(exclude,glob)' : ':(glob)';
  return (list ?? '')
    .split(',')
    .map((g) => g.trim().replace(/^\.\//, '').replace(/\/+$/, ''))
    .filter(Boolean)
    .flatMap((g) => {
      const base = g.startsWith('**/') || g.includes('/') ? g.replace(/^\//, '') : `**/${g}`;
      return [`${magic}${base}`, `${magic}${base}/**`];
    });
}

// A hit's line as it is sent: trimmed, at most MAX_HIT_TEXT of it around the first match, and the matches in it.
export function hitText(full: string, found: [number, number][]): Required<Pick<SearchHit, 'text' | 'ranges'>> {
  const lead = full.length - full.trimStart().length;
  const line = full.trim();
  const [start, end] = found[0] ?? [0, 0];
  const from = end - lead > MAX_HIT_TEXT ? Math.max(0, start - lead - BEFORE_HIT) : 0;
  const dots = from ? '…' : '';
  const text = dots + line.slice(from, from + MAX_HIT_TEXT);
  const shift = dots.length - from - lead;
  const ranges = found
    .map(([a, b]): [number, number] => [a + shift, Math.min(b + shift, text.length)])
    .filter(([a, b]) => a >= 0 && a < b);
  return { text, ranges };
}

type Row = { file: string; line: number; full: string; found: [number, number][] };

// The lines with a match, in the chat's folder with VS Code's options; in a repo it skips ignored files.
async function matchedLines(cwd: string, query: string, o: SearchOptions): Promise<Iterable<Row> | { error: string }> {
  const q = o.regex ? query : query.trim();
  if (q.length < 2) return [];
  const re = searchRegex(q, o);
  if ('error' in re) return re;
  const flags = ['-z', '-n', '-I', '--no-full-name', o.regex ? '-P' : '-F'];
  if (!o.caseSensitive) flags.push('-i');
  if (o.wholeWord) flags.push('-w');
  const specs = [...globSpecs(o.include, false), ...globSpecs(o.exclude, true)];
  const args = (extra: string[]) => ['grep', ...flags, ...extra, '-e', q, ...(specs.length ? ['--', ...specs] : [])];
  let out: string;
  try {
    out = await safeGit(cwd, args(['--untracked']), [0, 1]).catch(() =>
      safeGit(cwd, args(['--no-index', '--exclude-standard']), [0, 1]),
    );
  } catch (e) {
    return { error: errText(e).split('\n')[0] };
  }
  return matchesIn(out, re);
}

function* matchesIn(out: string, re: RegExp): Iterable<Row> {
  for (const row of out.split('\n')) {
    const [file, line, full] = row.split('\0');
    if (!file || full === undefined) continue;
    const found = matchRanges(full, re);
    if (found.length) yield { file, line: Number(line), full, found };
  }
}

// The first lines with a match. Each hit carries the match ranges in its shown text as a JS RegExp finds them.
export async function searchFiles(cwd: string, query: string, o: SearchOptions = {}): Promise<SearchReply> {
  const rows = await matchedLines(cwd, query, o);
  if ('error' in rows) return { hits: [], more: false, error: rows.error };
  const hits: SearchHit[] = [];
  for (const { file, line, full, found } of rows) {
    if (hits.length === MAX_HITS) return { hits, more: true };
    hits.push({ path: file, line, ...hitText(full, found) });
  }
  return { hits, more: false };
}

// Every place the search finds, by file.
export async function searchPlaces(cwd: string, query: string, o: SearchOptions = {}): Promise<PlacesReply> {
  const started = Date.now();
  const rows = await matchedLines(cwd, query, o);
  if ('error' in rows) return { files: [], error: rows.error };
  const files = new Map<string, FilePlaces>();
  for (const { file, line, found } of rows) {
    const f = files.get(file) ?? { path: file, mtime: 0, lines: [], places: 0 };
    f.lines.push(line);
    f.places += found.length;
    files.set(file, f);
  }
  const mtimeOf = async (file: string) => {
    const mtime = (await stat(path.join(cwd, file)).catch(() => null))?.mtimeMs ?? 0;
    return mtime > started ? 0 : mtime;
  };
  return {
    files: await Promise.all([...files.values()].map(async (f) => ({ ...f, mtime: await mtimeOf(f.path) }))),
  };
}

export const searchOptions = (p: URLSearchParams): SearchOptions => ({
  caseSensitive: p.get('case') === '1',
  wholeWord: p.get('word') === '1',
  regex: p.get('regex') === '1',
  include: p.get('include') ?? undefined,
  exclude: p.get('exclude') ?? undefined,
});
