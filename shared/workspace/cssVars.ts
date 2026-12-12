// CSS custom properties of one stylesheet: where each `--name` is defined (with its value and rule selector) and
// where `var(--name)` uses it. Lines and columns are 1-based, like TsSpan.
export type CssVarSpan = { path: string; line: number; col: number; endLine: number; endCol: number; text: string };
export type CssVarDef = CssVarSpan & { name: string; value: string; selector: string };
export type CssVarUse = CssVarSpan & { name: string; fallback?: boolean };
export type CssVarIndex = { defs: CssVarDef[]; uses: CssVarUse[] };

export const CSS_FILE = /\.(css|scss|less)$/;
export const SCRIPT_FILE = /\.(ts|tsx|js|jsx)$/;

const blank = (s: string) => s.replace(/[^\n]/g, ' ');

// Comments become spaces so offsets stay put; `//` comments only in SCSS and Less, and never after `:` (urls).
export function stripComments(text: string, lineComments = false) {
  const re = lineComments ? /\/\*[\s\S]*?(?:\*\/|$)|(?<!:)\/\/[^\n]*/g : /\/\*[\s\S]*?(?:\*\/|$)/g;
  return text.replace(re, blank);
}

const TOKEN = /[{};]|(?<![\w-])(--[\w-]+)\s*:\s*([^;{}]*)|var\(\s*(--[\w-]+)(?:\s*,)?/g;

// Offset to 1-based line and column spans, with the trimmed text of the start line.
function spanner(path: string, text: string) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
  const lineOf = (off: number) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= off) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  return (from: number, to: number): CssVarSpan => {
    const a = lineOf(from);
    const b = lineOf(to);
    const line = text.slice(starts[a], starts[a + 1] ?? text.length).trim();
    return { path, line: a + 1, col: from - starts[a] + 1, endLine: b + 1, endCol: to - starts[b] + 1, text: line };
  };
}

const USE = /var\(\s*(--[\w-]+)\s*(,)?/g;

export function parseCssVars(path: string, text: string): CssVarIndex {
  const src = stripComments(text, !path.endsWith('.css'));
  const span = spanner(path, text);
  const defs: CssVarDef[] = [];
  const uses: CssVarUse[] = [];
  const addUses = (chunk: string, offset: number) => {
    for (const u of chunk.matchAll(USE)) {
      const from = offset + (u.index ?? 0) + u[0].indexOf('--');
      uses.push({ ...span(from, from + u[1].length), name: u[1], fallback: !!u[2] });
    }
  };
  const selectors: string[] = [];
  let boundary = 0;
  for (const m of src.matchAll(TOKEN)) {
    const at = m.index ?? 0;
    if (m[0] === '{') selectors.push(src.slice(boundary, at).trim().replace(/\s+/g, ' '));
    else if (m[0] === '}') selectors.pop();
    else if (m[1] && selectors.length) {
      const inner = selectors.filter((s) => !s.startsWith('@')).join(' ');
      defs.push({
        ...span(at, at + m[1].length),
        name: m[1],
        value: m[2].trim(),
        selector: inner || selectors.join(' '),
      });
      addUses(m[2], at + m[0].indexOf(m[2]));
    } else if (m[3]) addUses(m[0], at);
    if (m[0].length === 1) boundary = at + 1;
  }
  return { defs, uses };
}

const SCRIPT_DEF =
  /(['"`])(--[\w-]+)\1\s*:|setProperty\(\s*(['"`])(--[\w-]+)\3|(?<=['"`](?:[^'"`\n]*;)?\s*)(--[\w-]+)\s*:/g;

// Custom properties a script sets: `{ '--x': ... }` keys, `style.setProperty('--x', ...)` and `--x: ...` in a style string.
// They have no value.
export function parseScriptCssVars(path: string, text: string): CssVarDef[] {
  if (!text.includes('--')) return [];
  const span = spanner(path, text);
  return [...text.matchAll(SCRIPT_DEF)].map((m) => {
    const name = m[2] ?? m[4] ?? m[5];
    const from = (m.index ?? 0) + m[0].indexOf(name);
    return { ...span(from, from + name.length), name, value: '', selector: '' };
  });
}
