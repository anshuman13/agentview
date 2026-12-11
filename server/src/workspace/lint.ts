import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { LintDiagnostic, LintReply } from '../../../shared/protocol.js';
import { exec, type ExecError } from '../../../shared/node/exec.js';
import { projectBiome, projectRuff } from './format.js';
import { safeResolve } from './paths.js';

const LINT_TIMEOUT = 10_000;
const LINTABLE = /\.(c|m)?(j|t)sx?$|\.jsonc?$|\.css$/;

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
    };
  });
}

async function run(cmd: string, args: string[], cwd: string, input?: string) {
  try {
    return (await exec(cmd, args, { cwd, input, timeout: LINT_TIMEOUT, maxBuffer: 20_000_000 })).stdout;
  } catch (err) {
    const e = err as ExecError;
    if (e.killed) throw new Error(`${path.basename(cmd)} took over ${LINT_TIMEOUT / 1000} seconds`);
    return e.stdout ?? '';
  }
}

// ruff on the text; an absent ruff (spawn error, no output) gives no diagnostics.
async function lintPython(root: string, file: string, text: string): Promise<LintReply> {
  const args = ['check', '--output-format=json', '--no-fix', `--stdin-filename=${file}`, '-'];
  try {
    return { diagnostics: parseRuffReport(await run(projectRuff(root, file), args, path.dirname(file), text)) };
  } catch (err) {
    return { error: (err as Error).message };
  }
}

// Biome lints stdin without reporting, so the text is linted as a temp copy with the project's config.
export async function lintFile(root: string, rel: string, text: string): Promise<LintReply> {
  const file = safeResolve(root, rel);
  if (/\.pyi?$/.test(file)) return lintPython(root, file, text);
  const biome = LINTABLE.test(file) && projectBiome(root, file);
  if (!biome) return { diagnostics: [] };
  const dir = await mkdtemp(path.join(tmpdir(), 'agentview-lint-'));
  try {
    const copy = path.join(dir, path.basename(file));
    await writeFile(copy, text);
    const args = ['lint', `--config-path=${biome.cwd}`, '--reporter=json', '--max-diagnostics=200', copy];
    const diagnostics = parseBiomeReport(await run(biome.bin, args, biome.cwd));
    if (!diagnostics.some((d) => d.fixable)) return { diagnostics };
    const fixed = await run(biome.bin, ['lint', '--write', `--stdin-file-path=${file}`], biome.cwd, text);
    return fixed && fixed !== text ? { diagnostics, fixed } : { diagnostics };
  } catch (err) {
    return { error: (err as Error).message };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
