import { safeGit } from '../git.js';
import { guardedGit } from './guard.js';

const REV = /^[0-9a-f]{4,40}$/i;

// A commit's changes as a mail patch, `work` the working tree against HEAD, `INDEX` the staged changes.
export async function patchOf(cwd: string, query: URLSearchParams) {
  const rev = query.get('rev') ?? '';
  if (rev === 'work') return { patch: await safeGit(cwd, ['diff', '--binary', 'HEAD']) };
  if (rev === 'INDEX') return { patch: await safeGit(cwd, ['diff', '--binary', '--cached']) };
  if (!REV.test(rev)) throw new Error('rev must be a commit hash, work or INDEX');
  return { patch: await safeGit(cwd, ['format-patch', '-1', '--binary', '--stdout', rev]) };
}

// Applies a patch to the working tree and index; on conflict git leaves the markers and its error is shown.
export function applyPatch(cwd: string, body: Record<string, unknown>) {
  const patch = typeof body.patch === 'string' ? body.patch : '';
  if (!patch.trim()) throw new Error('The patch is empty');
  return guardedGit(cwd, ['apply', '--3way', '-'], undefined, undefined, patch.endsWith('\n') ? patch : `${patch}\n`);
}
