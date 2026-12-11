import { resolve } from '../../docs/markdownRender';
import type { Problem } from '../problems/problemStore';

const slug = (raw: string) =>
  raw
    .toLowerCase()
    .replace(/<[^>]+>|[^\p{L}\p{N}\s_-]/gu, '')
    .trim()
    .replace(/\s+/g, '-') || 'section';

// The lines outside frontmatter and fenced code, with their 0-based numbers.
function proseLines(text: string) {
  const lines = text.split('\n').map((l) => l.replace(/\r$/, ''));
  const out: { n: number; text: string }[] = [];
  let fence = '';
  const start = lines[0] === '---' ? lines.indexOf('---', 1) + 1 : 0;
  for (let i = start; i < lines.length; i++) {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(lines[i])?.[1];
    if (f && (!fence || (f[0] === fence[0] && f.length >= fence.length))) fence = fence ? '' : f;
    else if (!fence) out.push({ n: i, text: lines[i] });
  }
  return out;
}

// The heading ids the preview gives the file, in order, with -1, -2 for repeats (toHtml in markdownRender.ts).
export function headingSlugs(text: string) {
  const seen = new Map<string, number>();
  const ids: string[] = [];
  for (const { text: l } of proseLines(text)) {
    const m = /^ {0,3}#{1,6}(?:\s+(.*?))?(?:\s+#+)?\s*$/.exec(l);
    if (!m) continue;
    const base = slug(m[1] ?? '');
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    ids.push(n ? `${base}-${n}` : base);
  }
  return ids;
}

// The link from one repo file to another, relative to the first file's folder.
export function relativePath(from: string, to: string) {
  const a = from.split('/').slice(0, -1);
  const b = to.split('/');
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  const up = a.slice(i).map(() => '..');
  const rest = b.slice(i).join('/');
  return up.length ? `${up.join('/')}/${rest}` : rest;
}

export const encodeLink = (path: string) => path.replace(/[ ()<>]/g, encodeURIComponent);

// The files and folders (ending in /) right inside the folder a typed link path points at, relative to the file.
export function pathEntries(file: string, typed: string, files: string[]) {
  const dirPart = typed.slice(0, typed.lastIndexOf('/') + 1);
  const dir = resolve(file, dirPart || '.');
  const prefix = dir ? `${dir}/` : '';
  const out = new Set<string>();
  for (const f of files) {
    if (!f.startsWith(prefix) || f === file) continue;
    const rest = f.slice(prefix.length).split('/');
    out.add(rest.length > 1 ? `${rest[0]}/` : rest[0]);
  }
  return [...out].sort((x, y) => Number(!x.endsWith('/')) - Number(!y.endsWith('/')) || x.localeCompare(y));
}

const decode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

export type MdLink = { line: number; col: number; endCol: number; file: string; fragment: string | null };

const LINK = /\]\(\s*<?([^)\s>]*)>?(?:\s+["'][^)]*["'])?\)|^ {0,3}\[[^\]]+\]:\s*<?([^\s>]+)>?/g;

// One link match on line `n`, or null for an external link.
function linkAt(path: string, n: number, m: RegExpMatchArray): MdLink | null {
  const href = m[1] ?? m[2];
  if (!href || /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//')) return null;
  const at = (m.index ?? 0) + m[0].indexOf(href, m[1] === undefined ? m[0].indexOf(']:') : 2);
  const hash = href.indexOf('#');
  const file = hash < 0 ? href : href.slice(0, hash);
  return {
    line: n + 1,
    col: at + 1,
    endCol: at + href.length + 1,
    file: file ? resolve(path, decode(file)) : '',
    fragment: hash < 0 ? null : decode(href.slice(hash + 1)),
  };
}

// The relative links and link definitions of a Markdown text; external links and inline code are left out.
export function localLinks(path: string, text: string): MdLink[] {
  return proseLines(text).flatMap(({ n, text: l }) => {
    const plain = l.replace(/`[^`]*`/g, (c) => ' '.repeat(c.length));
    return [...plain.matchAll(LINK)].flatMap((m) => linkAt(path, n, m) ?? []);
  });
}

// Warnings for links to files that do not exist and to headings the target file lacks (VS Code's markdown.validate).
export function linkProblems(path: string, text: string, files: string[], texts: Map<string, string>): Problem[] {
  const known = new Set(files);
  const isDir = (p: string) => !p || files.some((f) => f.startsWith(`${p}/`));
  const problems: Problem[] = [];
  const warn = (l: MdLink, message: string) =>
    problems.push({
      path,
      line: l.line,
      col: l.col,
      endLine: l.line,
      endCol: l.endCol,
      severity: 'warning',
      message,
      source: 'markdown',
    });
  for (const l of localLinks(path, text)) {
    if (l.file && !known.has(l.file) && !isDir(l.file)) {
      warn(l, `No file found at '${l.file}'`);
      continue;
    }
    if (!l.fragment) continue;
    const target = l.file ? texts.get(l.file) : text;
    if (target !== undefined && !headingSlugs(target).includes(l.fragment.toLowerCase()))
      warn(l, `No heading found named '#${l.fragment}'`);
  }
  return problems;
}
