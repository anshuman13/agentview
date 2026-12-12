import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { LintDiagnostic, LintReply } from '../../../../shared/protocol.js';
import { exec, type ExecError } from '../../../../shared/node/exec.js';
import { projectBiome, projectEslint, projectRuff } from './format.js';
import { safeResolve } from '../paths.js';

const LINT_TIMEOUT = 10_000;
const LINTABLE = /\.(c|m)?(j|t)sx?$|\.jsonc?$|\.css$/;
const ESLINTABLE = /\.(c|m)?(j|t)sx?$/;

type BiomePos = { line: number; column: number };
type BiomeReport = {
  diagnostics?: {
    severity: string;
    message: string;
    category?: string;
    location?: { start?: BiomePos; end?: BiomePos };
    advices?: { text?: string }[];
  }[];
};

const severityOf = (s: string): LintDiagnostic['severity'] =>
  s === 'error' || s === 'fatal' ? 'error' : s === 'warning' ? 'warning' : 'info';

// Biome's rule page, the link its console reporter prints: lint/style/useConst is /linter/rules/use-const.
const biomeDocs = (category: string) =>
  `https://biomejs.dev/linter/rules/${(category.split('/').at(-1) ?? '').replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()}`;

// The diagnostics of `biome lint --reporter=json` output; other lines (warnings, the summary box) are skipped.
export function parseBiomeReport(out: string): LintDiagnostic[] {
  const line = out.split('\n').find((l) => l.startsWith('{"'));
  if (!line) return [];
  const report = JSON.parse(line) as BiomeReport;
  return (report.diagnostics ?? [])
    .filter((d) => d.location?.start && d.category?.startsWith('lint/'))
    .map((d) => {
      const start = d.location?.start as BiomePos;
      const end = d.location?.end ?? start;
      return {
        line: start.line,
        col: start.column,
        endLine: end.line,
        endCol: end.column,
        message: d.message,
        severity: severityOf(d.severity),
        rule: d.category ?? '',
        fixable: (d.advices ?? []).some((a) => a.text?.startsWith('Safe fix')),
        url: biomeDocs(d.category ?? ''),
      };
    });
}

type RuffPos = { row: number; column: number };
type RuffDiagnostic = {
  code: string | null;
  message: string;
  location: RuffPos;
  end_location?: RuffPos;
  fix?: { applicability?: string } | null;
  url?: string | null;
};

// The diagnostics of `ruff check --output-format=json`; a syntax error has code invalid-syntax or none.
export function parseRuffReport(out: string): LintDiagnostic[] {
  const start = out.indexOf('[');
  if (start < 0) return [];
  return (JSON.parse(out.slice(start)) as RuffDiagnostic[]).map((d) => {
    const end = d.end_location ?? d.location;
    const syntax = !d.code || d.code === 'invalid-syntax';
    return {
      line: d.location.row,
      col: d.location.column,
      endLine: end.row,
      endCol: end.column,
      message: d.message,
      severity: syntax ? 'error' : 'warning',
      rule: syntax ? 'invalid-syntax' : (d.code as string),
      fixable: d.fix?.applicability === 'safe',
      tool: 'ruff',
      ...(d.url ? { url: d.url } : {}),
    };
  });
}

type EslintMessage = {
  ruleId: string | null;
  fatal?: boolean;
  severity: number;
  message: string;
  line: number;
  column: number;
  endLine?: number;
  endColumn?: number;
  fix?: unknown;
};

type EslintResult = { messages: EslintMessage[] };
type EslintMeta = { results: EslintResult[]; metadata?: { rulesMeta?: Record<string, { docs?: { url?: string } }> } };

// The messages of `eslint --format json-with-metadata` (or json) for one file, with each rule's docs url; rule-less
// notices (an ignored file) are dropped.
export function parseEslintReport(out: string): LintDiagnostic[] {
  const start = out.search(/[[{]/);
  if (start < 0) return [];
  const report = JSON.parse(out.slice(start)) as EslintResult[] | EslintMeta;
  const [result] = Array.isArray(report) ? report : report.results;
  const meta = Array.isArray(report) ? {} : (report.metadata?.rulesMeta ?? {});
  return (result?.messages ?? [])
    .filter((m) => m.ruleId || m.fatal)
    .map((m) => ({
      line: m.line,
      col: m.column,
      endLine: m.endLine ?? m.line,
      endCol: m.endColumn ?? m.column,
      message: m.message,
      severity: m.severity === 2 ? 'error' : 'warning',
      rule: m.ruleId ?? 'parse-error',
      fixable: Boolean(m.fix),
      tool: 'eslint' as const,
      ...(m.ruleId && meta[m.ruleId]?.docs?.url ? { url: meta[m.ruleId].docs?.url } : {}),
    }));
}

export async function run(cmd: string, args: string[], cwd: string, input?: string) {
  try {
    return (await exec(cmd, args, { cwd, input, timeout: LINT_TIMEOUT, maxBuffer: 20_000_000 })).stdout;
  } catch (err) {
    const e = err as ExecError;
    if (e.killed) throw new Error(`${path.basename(cmd)} took over ${LINT_TIMEOUT / 1000} seconds`);
    return e.stdout ?? '';
  }
}

// The reply with the text after the linter's safe fixes, run only when some diagnostic is fixable.
async function withFixes(diagnostics: LintDiagnostic[], text: string, fix: () => Promise<string | undefined>) {
  if (!diagnostics.some((d) => d.fixable)) return { diagnostics };
  const fixed = await fix();
  return fixed && fixed !== text ? { diagnostics, fixed } : { diagnostics };
}

// ruff on the text; an absent ruff (spawn error, no output) gives no diagnostics. With --fix on stdin ruff prints
// the fixed text.
async function lintPython(root: string, file: string, text: string): Promise<LintReply> {
  const ruff = projectRuff(root, file);
  const cwd = path.dirname(file);
  const stdin = [`--stdin-filename=${file}`, '-'];
  try {
    const diagnostics = parseRuffReport(
      await run(ruff, ['check', '--output-format=json', '--no-fix', ...stdin], cwd, text),
    );
    return await withFixes(diagnostics, text, () => run(ruff, ['check', '--fix', '--quiet', ...stdin], cwd, text));
  } catch (err) {
    return { error: (err as Error).message };
  }
}

type Eslint = { bin: string; cwd: string };
const eslintArgs = (file: string) => ['--stdin', `--stdin-filename=${file}`];

// ESLint's fixed text of stdin: --fix-dry-run puts it in the report's output.
export async function eslintFixed(eslint: Eslint, file: string, text: string) {
  const out = await run(eslint.bin, [...eslintArgs(file), '--format=json', '--fix-dry-run'], eslint.cwd, text);
  const start = out.indexOf('[');
  return start < 0 ? undefined : (JSON.parse(out.slice(start)) as { output?: string }[])[0]?.output;
}

// ESLint on stdin from the config's folder.
async function lintEslint(eslint: Eslint, file: string, text: string): Promise<LintReply> {
  try {
    const out = await run(eslint.bin, [...eslintArgs(file), '--format=json-with-metadata'], eslint.cwd, text);
    return await withFixes(parseEslintReport(out), text, () => eslintFixed(eslint, file, text));
  } catch (err) {
    return { error: (err as Error).message };
  }
}

// Biome lints stdin without reporting, so the text is linted as a temp copy with the project's config. Without a
// Biome config, the project's ESLint lints JS and TS.
export async function lintFile(root: string, rel: string, text: string): Promise<LintReply> {
  const file = safeResolve(root, rel);
  if (/\.pyi?$/.test(file)) return lintPython(root, file, text);
  if (!LINTABLE.test(file)) return { diagnostics: [] };
  const biome = projectBiome(root, file);
  const eslint = !biome && ESLINTABLE.test(file) && projectEslint(root, file);
  if (eslint) return lintEslint(eslint, file, text);
  if (!biome) return { diagnostics: [] };
  const dir = await mkdtemp(path.join(tmpdir(), 'agentview-lint-'));
  try {
    const copy = path.join(dir, path.basename(file));
    await writeFile(copy, text);
    const args = ['lint', `--config-path=${biome.cwd}`, '--reporter=json', '--max-diagnostics=200', copy];
    const diagnostics = parseBiomeReport(await run(biome.bin, args, biome.cwd));
    return await withFixes(diagnostics, text, () =>
      run(biome.bin, ['lint', '--write', `--stdin-file-path=${file}`], biome.cwd, text),
    );
  } catch (err) {
    return { error: (err as Error).message };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
