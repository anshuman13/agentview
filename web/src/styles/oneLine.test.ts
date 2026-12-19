import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'bun:test';
import { ONE_LINE } from './oneLine';

// Text wraps by default. Every place that cuts text to one line (or a few) must be on the ONE_LINE list with the
// route to its full text; a new cut fails here, and so does a listed cut that is gone, so the list only shrinks.

const src = join(import.meta.dir, '..');
const files = (dir: string, ext: RegExp): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p, ext) : ext.test(n) ? [p] : [];
  });

const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const CUT = /(?:^|[;\s])(?:text-overflow\s*:\s*(?:ellipsis|clip)|(?:-webkit-)?line-clamp\s*:\s*(?!unset|none)[^;\s])/;

// One site per CSS rule whose own body cuts text, keyed by file and selector.
function cssCuts(path: string): string[] {
  const css = strip(readFileSync(path, 'utf8'));
  const out: string[] = [];
  const stack: { prelude: string; start: number }[] = [];
  let last = 0;
  for (let i = 0; i < css.length; i++) {
    if (css[i] === '{') {
      stack.push({ prelude: css.slice(last, i).trim(), start: i + 1 });
      last = i + 1;
    } else if (css[i] === '}') {
      const open = stack.pop();
      const body = open ? css.slice(open.start, i).replace(/\{[^{}]*\}/g, '') : '';
      if (open && CUT.test(body)) out.push(open.prelude.replace(/\s+/g, ' '));
      last = i + 1;
    } else if (css[i] === ';') last = i + 1;
  }
  return out;
}

// One site per JSX `truncate` or `whenTruncated` prop, keyed by file and the trimmed line.
const PROP = /(^|[ \t])(truncate|whenTruncated)(=\{|[ \t]*\/?>|[ \t]*$|[ \t]+[a-zA-Z])/;
const propCuts = (path: string) =>
  readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => PROP.test(line))
    .map((line) => line.trim());

const key = (file: string, selector: string) => `${file} | ${selector}`;
const found = [
  ...files(src, /\.css$/).flatMap((f) => cssCuts(f).map((s) => key(relative(src, f), s))),
  ...files(src, /\.tsx$/)
    .filter((f) => !/\.test\.tsx$/.test(f))
    .flatMap((f) => propCuts(f).map((s) => key(relative(src, f), s))),
];
const listed = ONE_LINE.map((e) => key(e.file, e.selector));

// Multiset difference: a selector cut twice in one file needs two entries.
const minus = (a: string[], b: string[]) => {
  const left = [...b];
  return a.filter((k) => {
    const i = left.indexOf(k);
    if (i < 0) return true;
    left.splice(i, 1);
    return false;
  });
};

describe('one-line text', () => {
  it('finds cuts to check', () => {
    expect(found.length).toBeGreaterThan(0);
  });

  it('cuts text only where the allowlist says', () => {
    expect(minus(found, listed)).toEqual([]);
  });

  it('lists no cut that is gone, so the list only shrinks', () => {
    expect(minus(listed, found)).toEqual([]);
  });

  it('names a route to the full text for every entry', () => {
    expect(ONE_LINE.filter((e) => !e.route.trim()).map((e) => key(e.file, e.selector))).toEqual([]);
  });
});
