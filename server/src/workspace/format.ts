import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { FormatReply } from '../../../shared/protocol.js';
import { inside } from '../../../shared/util.js';
import { exec, type ExecError } from '../../../shared/node/exec.js';
import { safeResolve } from './paths.js';

export type Formatter = { tool: string; cmd: string; args: string[]; cwd: string };

const FORMAT_TIMEOUT = 10_000;
const OWN_BIOME = path.resolve(import.meta.dir, '../../../node_modules/.bin/biome');
const BIOME_EXT = /\.(c|m)?(j|t)sx?$|\.jsonc?$|\.css$/;

const biome = (bin: string, file: string, cwd: string): Formatter => ({
  tool: 'biome',
  cmd: bin,
  args: ['format', `--stdin-file-path=${file}`],
  cwd,
});

function hasPrettierConfig(dir: string) {
  const names = existsSync(dir) ? readdirSync(dir) : [];
  if (names.some((n) => n.startsWith('.prettierrc') || n.startsWith('prettier.config.'))) return true;
  if (!names.includes('package.json')) return false;
  try {
    return 'prettier' in JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
  } catch {
    return false;
  }
}

// The folder chain from the file's folder up to the root, nearest first.
function chain(root: string, file: string) {
  const dirs: string[] = [];
  for (let d = path.dirname(file); inside(d, root); d = path.dirname(d)) {
    dirs.push(d);
    if (d === root) break;
  }
  return dirs;
}

function bin(dirs: string[], tool: string) {
  for (const d of dirs) {
    const p = path.join(d, 'node_modules/.bin', tool);
    if (existsSync(p)) return p;
  }
  return null;
}

// The nearest folder with a Biome config and its node_modules binary.
export function projectBiome(root: string, file: string) {
  const dirs = chain(path.resolve(root), file);
  for (const [i, d] of dirs.entries()) {
    const b =
      (existsSync(path.join(d, 'biome.json')) || existsSync(path.join(d, 'biome.jsonc'))) &&
      bin(dirs.slice(i), 'biome');
    if (b) return { bin: b, cwd: d };
  }
  return null;
}

function hasEslintConfig(dir: string) {
  const names = existsSync(dir) ? readdirSync(dir) : [];
  if (names.some((n) => n.startsWith('eslint.config.') || n.startsWith('.eslintrc'))) return true;
  if (!names.includes('package.json')) return false;
  try {
    return 'eslintConfig' in JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
  } catch {
    return false;
  }
}

// The nearest folder with an ESLint config and its node_modules binary.
export function projectEslint(root: string, file: string) {
  const dirs = chain(path.resolve(root), file);
  for (const [i, d] of dirs.entries()) {
    const b = hasEslintConfig(d) && bin(dirs.slice(i), 'eslint');
    if (b) return { bin: b, cwd: d };
  }
  return null;
}

// ruff from the nearest .venv or venv on the way up, else the one on PATH.
export function projectRuff(root: string, file: string) {
  for (const d of chain(path.resolve(root), file))
    for (const v of ['.venv', 'venv']) {
      const p = path.join(d, v, 'bin/ruff');
      if (existsSync(p)) return p;
    }
  return 'ruff';
}

// The nearest Biome or Prettier config with its node_modules binary.
function projectFormatter(root: string, file: string): Formatter | null {
  const dirs = chain(path.resolve(root), file);
  for (const [i, d] of dirs.entries()) {
    const up = dirs.slice(i);
    const b = (existsSync(path.join(d, 'biome.json')) || existsSync(path.join(d, 'biome.jsonc'))) && bin(up, 'biome');
    if (b) return biome(b, file, d);
    const p = hasPrettierConfig(d) && bin(up, 'prettier');
    if (p) return { tool: 'prettier', cmd: p, args: [`--stdin-filepath=${file}`], cwd: d };
  }
  return null;
}

function languageFormatter(root: string, file: string): Formatter | null {
  const cwd = path.dirname(file);
  if (file.endsWith('.go')) return { tool: 'gofmt', cmd: 'gofmt', args: [], cwd };
  if (file.endsWith('.rs')) return { tool: 'rustfmt', cmd: 'rustfmt', args: ['--emit', 'stdout'], cwd };
  if (/\.pyi?$/.test(file))
    return { tool: 'ruff', cmd: projectRuff(root, file), args: ['format', `--stdin-filename=${file}`, '-'], cwd };
  if (BIOME_EXT.test(file)) return biome(OWN_BIOME, file, cwd);
  return null;
}

// The project's own formatter for an absolute file inside root, else a formatter by language, else null.
export const formatterFor = (root: string, file: string) =>
  projectFormatter(root, file) ?? languageFormatter(root, file);

// Pipes text through the formatter; the reply carries the formatted text or the first line of what went wrong.
export async function runFormatter(f: Formatter, text: string, timeout = FORMAT_TIMEOUT): Promise<FormatReply> {
  try {
    return { text: (await exec(f.cmd, f.args, { cwd: f.cwd, input: text, timeout, maxBuffer: 20_000_000 })).stdout };
  } catch (err) {
    const e = err as ExecError;
    if (e.killed) return { error: `${f.tool} took over ${timeout / 1000} seconds` };
    if (e.code === 'ENOENT') return { error: `${f.tool} is not installed` };
    const line = (e.stderr ?? '').split('\n').find((l) => l.trim()) ?? e.message.split('\n')[0];
    return { error: `${f.tool}: ${line.trim()}` };
  }
}

export async function formatFile(root: string, rel: string, text: string): Promise<FormatReply> {
  const f = formatterFor(root, safeResolve(root, rel));
  return f ? runFormatter(f, text) : { error: 'none', none: true };
}
