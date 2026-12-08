import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'bun:test';
import { codeDirAfterEdit } from './codeDir.js';

const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'av-codedir-')));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const repo = path.join(tmp, 'repo');
const paseoA = path.join(tmp, 'paseo', 'repo', 'a');
const paseoB = path.join(tmp, 'paseo', 'repo', 'b');
const claudeTree = path.join(repo, '.claude', 'worktrees', 'fix');
const other = path.join(tmp, 'other');
mkdirSync(path.join(repo, '.git'), { recursive: true });
mkdirSync(path.join(other, '.git'), { recursive: true });
for (const w of [paseoA, paseoB, claudeTree]) {
  mkdirSync(path.join(w, 'src'), { recursive: true });
  writeFileSync(path.join(w, '.git'), `gitdir: ${repo}/.git/worktrees/${path.basename(w)}\n`);
}
const allowed = () => true;
const after = (file: string, current?: string, cwd = repo) => codeDirAfterEdit(file, cwd, current, allowed);

describe('codeDirAfterEdit', () => {
  it('follows an edit into a worktree, then into a second one', () => {
    const first = after(path.join(paseoA, 'src/x.ts'));
    expect(first).toBe(paseoA);
    expect(after(path.join(paseoB, 'src/y.ts'), first)).toBe(paseoB);
  });

  it('follows a worktree inside the repo and comes back for an edit in the chat folder', () => {
    expect(after(path.relative(repo, path.join(claudeTree, 'src/x.ts')))).toBe(claudeTree);
    expect(after('README.md', paseoA)).toBeUndefined();
  });

  it('keeps the current folder for edits outside any worktree', () => {
    expect(after(path.join(other, 'a.txt'), paseoA)).toBe(paseoA);
    expect(after(path.join(tmp, 'notes.md'), paseoA)).toBe(paseoA);
  });

  it('stays home when the chat itself is in the worktree', () => {
    expect(after(path.join(paseoA, 'src/x.ts'), undefined, path.join(paseoA, 'src'))).toBeUndefined();
  });

  it('ignores worktrees outside the workspace folders', () => {
    expect(codeDirAfterEdit(path.join(paseoA, 'src/x.ts'), repo, undefined, () => false)).toBeUndefined();
  });
});
