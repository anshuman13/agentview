import { git } from '../git.js';

export type Body = Record<string, unknown>;

export const text = (body: Body, key: string) => {
  const v = body[key];
  return typeof v === 'string' ? v.trim() : '';
};

// A ref, hash or remote name from the request: present and never an option.
export function arg(body: Body, key: string, what = key) {
  const v = text(body, key);
  if (!v || v.startsWith('-')) throw new Error(`Pick a ${what}`);
  return v;
}

// Two or more commit hashes from the request, short or whole.
export function commitHashes(hashes: unknown[]) {
  if (hashes.length < 2 || hashes.some((h) => typeof h !== 'string' || !/^[0-9a-f]{4,40}$/.test(h)))
    throw new Error('Pick two or more commits');
  return hashes as string[];
}

export async function newRefName(cwd: string, body: Body, kind: 'branch' | 'tag') {
  const name = arg(body, 'name', `${kind} name`);
  const args = kind === 'branch' ? ['check-ref-format', '--branch', name] : ['check-ref-format', `refs/tags/${name}`];
  await git(cwd, args).catch(() => {
    throw new Error(`Not a valid ${kind} name: ${name}`);
  });
  return name;
}

export const exists = (cwd: string, ref: string) =>
  git(cwd, ['rev-parse', '--verify', '-q', ref], [0, 1]).then((h) => h.trim() !== '');

export const pushed = async (cwd: string, hash: string) =>
  (await git(cwd, ['branch', '-r', '--contains', hash])).trim() !== '';
export const parentsOf = async (cwd: string, hash: string) =>
  (await git(cwd, ['rev-list', '--parents', '-n', '1', hash])).trim().split(' ').slice(1);

export const isAncestor = (cwd: string, hash: string) =>
  git(cwd, ['merge-base', '--is-ancestor', hash, 'HEAD']).then(
    () => true,
    () => false,
  );
