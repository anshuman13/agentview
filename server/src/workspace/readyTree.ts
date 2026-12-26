import { dlopen, FFIType } from 'bun:ffi';
import { existsSync } from 'node:fs';
import { appendFile, constants, copyFile, cp, mkdir, readdir, readFile, symlink } from 'node:fs/promises';
import path from 'node:path';
import { exec } from '../../../shared/node/exec.js';
import { log } from '../log.js';
import { git, safeGit } from './git.js';

// Untracked settings a project needs to run.
export const SETTINGS =
  /(^|\/)(\.env(\..+)?|.+\.env|\.envrc|\.dev\.vars|\.npmrc|\.mcp\.json|local\.properties|settings\.local\.json)$/;
const MEKK_DIRS = ['.mekk', '.agentview'];
const UV_MS = 90_000;

let clonefile: ((from: string, to: string) => boolean) | null = null;

// One APFS call clones a whole folder without copying its data: 25,000 files in 0.2 s, where cp -Rc takes 8 s.
function cloneDir(from: string, to: string) {
  if (process.platform !== 'darwin') return false;
  if (!clonefile) {
    const lib = dlopen('libSystem.B.dylib', {
      clonefile: { args: [FFIType.cstring, FFIType.cstring, FFIType.u32], returns: FFIType.i32 },
    });
    const text = (s: string) => Buffer.from(`${s}\0`);
    clonefile = (a, b) => lib.symbols.clonefile(text(a), text(b), 0) === 0;
  }
  return clonefile(from, to);
}

const ignoredIn = async (repo: string) =>
  (await safeGit(repo, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory']))
    .split('\0')
    .filter(Boolean)
    .map((p) => p.replace(/\/$/, ''));

async function copySettings(repo: string, dir: string, files: string[]) {
  for (const f of files) {
    const to = path.join(dir, f);
    if (existsSync(to) || !existsSync(path.dirname(to))) continue;
    await copyFile(path.join(repo, f), to, constants.COPYFILE_FICLONE);
  }
}

// Specs and designs stay in the main checkout, so they outlive the worktree. A repo that does not ignore the folder gets
// its untracked files copied instead.
async function shareMekk(repo: string, dir: string, ignored: string[]) {
  for (const name of MEKK_DIRS) {
    const from = path.join(repo, name);
    const to = path.join(dir, name);
    if (!existsSync(from)) continue;
    if (!ignored.includes(name) || existsSync(to)) {
      const loose = (await git(repo, ['ls-files', '-z', '--others', '--', name])).split('\0').filter(Boolean);
      for (const f of loose) {
        await mkdir(path.dirname(path.join(dir, f)), { recursive: true });
        await cp(path.join(repo, f), path.join(dir, f), { force: false });
      }
      continue;
    }
    await symlink(from, to);
    // A pattern such as ".mekk/" matches a folder and not a link.
    if ((await git(dir, ['status', '--porcelain', '--', name])).trim()) await exclude(repo, `/${name}`);
  }
}

async function exclude(repo: string, line: string) {
  const file = path.resolve(repo, (await git(repo, ['rev-parse', '--git-path', 'info/exclude'])).trim());
  const text = await readFile(file, 'utf8').catch(() => '');
  if (text.split('\n').includes(line)) return;
  await mkdir(path.dirname(file), { recursive: true });
  await appendFile(file, `${text && !text.endsWith('\n') ? '\n' : ''}${line}\n`);
}

// A virtual environment holds absolute paths, so uv builds a new one from its cache.
async function syncPython(repo: string, dir: string, ignored: string[]) {
  for (const venv of ignored.filter((p) => path.basename(p) === '.venv')) {
    const at = path.join(dir, path.dirname(venv));
    if (!existsSync(path.join(at, 'uv.lock'))) continue;
    await exec('uv', ['sync', '--frozen'], { cwd: at, timeout: UV_MS }).catch((err) =>
      log('worktree', `uv sync failed in ${path.relative(repo, path.join(repo, path.dirname(venv))) || '.'}`, err),
    );
  }
}

// Gives a new worktree what git does not carry: settings, installed packages and Mekk's own folder. Paseo's setup script
// does the first two itself.
export async function readyTree(repo: string, dir: string, paseo = false) {
  const ignored = await ignoredIn(repo);
  await shareMekk(repo, dir, ignored);
  if (paseo) return;
  const own = await readdir(path.join(repo, '.claude')).catch(() => [] as string[]);
  const settings = [
    ...ignored.filter((p) => SETTINGS.test(p)),
    ...(own.includes('settings.local.json') ? ['.claude/settings.local.json'] : []),
  ];
  await copySettings(repo, dir, settings);
  for (const p of ignored.filter((x) => path.basename(x) === 'node_modules')) {
    const to = path.join(dir, p);
    if (!existsSync(to) && existsSync(path.dirname(to)) && !cloneDir(path.join(repo, p), to))
      log('worktree', `could not clone ${p}`);
  }
  // It can take a minute, and `uv run` waits for it by itself.
  void syncPython(repo, dir, ignored);
}
