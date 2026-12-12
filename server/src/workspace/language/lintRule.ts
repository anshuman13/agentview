import path from 'node:path';
import type { LintDiagnostic, LintRuleReply } from '../../../../shared/protocol.js';
import { type DiffLine, fileDiff } from '../../../../shared/text/lineDiff.js';
import { projectBiome, projectEslint, projectRuff } from './format.js';
import { eslintFixed, run } from './lint.js';
import { safeResolve } from '../paths.js';

// A change block starting at original line start, as its new lines when it touches line to endLine, else its old ones.
function blockLines(block: DiffLine[], start: number, line: number, endLine: number): string[] {
  const dels = block.filter(([m]) => m === '-').map(([, l]) => l);
  const adds = block.filter(([m]) => m === '+').map(([, l]) => l);
  const inside = (n: number) => n >= line && n <= endLine;
  if (dels.length === adds.length) return dels.map((l, k) => (inside(start + k) ? adds[k] : l));
  const touches = dels.length
    ? start <= endLine && start + dels.length - 1 >= line
    : inside(start) || start === endLine + 1;
  return touches ? adds : dels;
}

// The fixed text with only its changes that touch lines line to endLine of text; the others are put back. A block of n
// changed lines replaced by n lines is taken line by line; an insertion touches when it sits inside the range or right
// after it.
export function keepEditsIn(text: string, fixed: string, line: number, endLine: number): string {
  const out: string[] = [];
  let at = 1;
  let start = 1;
  let block: DiffLine[] = [];
  const flush = () => {
    out.push(...blockLines(block, start, line, endLine));
    block = [];
  };
  for (const d of fileDiff(text, fixed)) {
    if (d[0] === ' ') {
      if (block.length) flush();
      out.push(d[1]);
      at++;
      continue;
    }
    if (!block.length) start = at;
    block.push(d);
    if (d[0] === '-') at++;
  }
  if (block.length) flush();
  return out.join('\n');
}

const lineStart = (lines: string[], n: number) => lines.slice(0, n).reduce((sum, l) => sum + l.length + 1, 0);

// A comment line to set (or insert at n) with the caret column in it; null when the rule is already off there.
type LineEdit = { n: number; value: string; caret: number; insert?: boolean } | null;
const indentOf = (line: string) => /^\s*/.exec(line)?.[0] ?? '';

function ruffEdit(own: string, i: number, rule: string): LineEdit {
  const noqa = /#\s*noqa(:\s*([\w, ]*))?/i.exec(own);
  if (noqa && (!noqa[1] || noqa[2]?.split(/[\s,]+/).includes(rule))) return null;
  const value = noqa ? `${own.trimEnd()}, ${rule}` : `${own.trimEnd()}  # noqa: ${rule}`;
  return { n: i, value, caret: value.length };
}

function eslintEdit(own: string, above: string, i: number, rule: string): LineEdit {
  const has = /^(\s*\/\/ eslint-disable-next-line )([^-]*?)(\s+--.*)?$/.exec(above);
  if (!has) {
    const value = `${indentOf(own)}// eslint-disable-next-line ${rule}`;
    return { n: i, value, caret: value.length, insert: true };
  }
  if (has[2].split(/[\s,]+/).includes(rule)) return null;
  const head = `${has[1]}${has[2]}, ${rule}`;
  return { n: i - 1, value: head + (has[3] ?? ''), caret: head.length };
}

function biomeEdit(own: string, above: string, i: number, rule: string, css: boolean): LineEdit {
  const has = /^(\s*(?:\/\/|\/\*) biome-ignore )([^:]*?)(:.*)$/.exec(above);
  if (has) {
    if (has[2].split(/\s+/).includes(rule)) return null;
    const head = `${has[1]}${has[2]} ${rule}`;
    return { n: i - 1, value: head + has[3], caret: head.length };
  }
  const head = `${indentOf(own)}${css ? '/*' : '//'} biome-ignore ${rule}: `;
  return { n: i, value: `${head}${css ? ' */' : ''}`, caret: head.length, insert: true };
}

// The text with the diagnostic's rule turned off for its line: a biome-ignore or eslint-disable-next-line comment
// above it, merged into one already there, or ruff's trailing noqa. The caret goes where the reason is typed, or after
// the added rule.
export function disableComment(text: string, d: LintDiagnostic, file: string): { fixed: string; caret: number } {
  const lines = text.split('\n');
  const i = d.line - 1;
  const own = lines[i] ?? '';
  const above = i > 0 ? lines[i - 1] : '';
  const edit =
    d.tool === 'ruff'
      ? ruffEdit(own, i, d.rule)
      : d.tool === 'eslint'
        ? eslintEdit(own, above, i, d.rule)
        : biomeEdit(own, above, i, d.rule, /\.css$/.test(file));
  if (!edit) return { fixed: text, caret: lineStart(lines, i) + own.length };
  if (edit.insert) lines.splice(edit.n, 0, edit.value);
  else lines[edit.n] = edit.value;
  return { fixed: lines.join('\n'), caret: lineStart(lines, edit.n) + edit.caret };
}

// The linter's fixes for the diagnostic's rule alone: Biome --only and ruff --select on stdin, ESLint's fixes, each
// kept only where they touch the diagnostic's lines.
async function ruleFixed(root: string, file: string, text: string, d: LintDiagnostic) {
  if (d.tool === 'ruff')
    return run(
      projectRuff(root, file),
      ['check', '--select', d.rule, '--fix', '--quiet', `--stdin-filename=${file}`, '-'],
      path.dirname(file),
      text,
    );
  if (d.tool === 'eslint') {
    const eslint = projectEslint(root, file);
    return eslint ? eslintFixed(eslint, file, text) : undefined;
  }
  const biome = projectBiome(root, file);
  const only = `--only=${d.rule.replace(/^lint\//, '')}`;
  return biome && run(biome.bin, ['lint', '--write', only, `--stdin-file-path=${file}`], biome.cwd, text);
}

export async function lintRule(
  root: string,
  rel: string,
  text: string,
  action: 'fix' | 'disable',
  d: LintDiagnostic,
): Promise<LintRuleReply> {
  const file = safeResolve(root, rel);
  if (action === 'disable') return disableComment(text, d, file);
  try {
    const fixed = await ruleFixed(root, file, text, d);
    const kept = fixed ? keepEditsIn(text, fixed, d.line, d.endLine) : text;
    return kept === text ? { error: `No fix for ${d.rule} here` } : { fixed: kept };
  } catch (err) {
    return { error: (err as Error).message };
  }
}
