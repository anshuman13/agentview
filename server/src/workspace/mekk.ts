import { existsSync, lstatSync, readdirSync, renameSync } from 'node:fs';
import { appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { errText } from '../../../shared/util.js';
import { MEKK_DIR, OLD_DIR } from '../../../shared/workspace/mekk.js';
import { log } from '../log.js';
import { safeGit } from './git.js';

const isDir = (dir: string) => Boolean(lstatSync(dir, { throwIfNoEntry: false })?.isDirectory());

// How many folders of the path exist, -1 when the first does not.
function depth(root: string, parts: string[]) {
  let n = -1;
  for (let at = root; existsSync(at); at = path.join(at, parts[n])) if (++n === parts.length) break;
  return n;
}

// Where a path in a project's .mekk is on disk, whichever of the two names it was stored with: the project may not be
// moved yet, or it has both folders. A new file goes where its folder is.
export function onDisk(abs: string) {
  const m = /^(.*\/)\.(?:mekk|agentview)(\/.*)?$/s.exec(abs);
  if (!m || existsSync(abs)) return abs;
  const [, project, rest = ''] = m;
  const parts = rest.split('/').filter(Boolean);
  const dir = depth(project + OLD_DIR, parts) > depth(project + MEKK_DIR, parts) ? OLD_DIR : MEKK_DIR;
  return project + dir + rest;
}

const PATHS = /(?<![\w.~/-])\.(?:mekk|agentview)\/(?:specs|designs|sketches)(?:[\w./-]*[\w/-])?/g;

// A prompt with those paths as they are on disk in this project.
export const promptOnDisk = (cwd: string, text: string) =>
  text.replace(PATHS, (p) => onDisk(`${cwd}/${p}`).slice(cwd.length + 1));

const shown = async (cwd: string) =>
  (await safeGit(cwd, ['ls-files', '--others', '--exclude-standard', '--', OLD_DIR])) !== '';

// Whether git allows the move. Ignored files stay ignored: the new name goes in the repo's own exclude file.
async function gitReady(cwd: string) {
  try {
    if (await safeGit(cwd, ['ls-files', '--', OLD_DIR])) return false;
  } catch (err) {
    return /not a git repository/i.test(errText(err));
  }
  const ignored = await safeGit(cwd, ['check-ignore', `${MEKK_DIR}/`], [0, 1]);
  if (ignored || (await shown(cwd))) return true;
  const file = path.resolve(cwd, (await safeGit(cwd, ['rev-parse', '--git-path', 'info/exclude'])).trim());
  await mkdir(path.dirname(file), { recursive: true });
  await appendFile(file, `\n${MEKK_DIR}/\n`);
  return true;
}

// Renames a project's .agentview to .mekk, unless git tracks files in it, both hold files or something runs there.
export async function moveProject(cwd: string, busy: () => boolean) {
  const from = path.join(cwd, OLD_DIR);
  const to = path.join(cwd, MEKK_DIR);
  if (!isDir(from) || busy()) return;
  try {
    if (existsSync(to) && readdirSync(to).length) return log('mekk', `${from} and ${to} both have files, using ${to}`);
    if (!(await gitReady(cwd)) || busy()) return;
    renameSync(from, to);
    log('mekk', `moved ${from} to ${to}`);
  } catch (err) {
    log('mekk', `could not move ${from}`, err);
  }
}
