import { afterEach, describe, expect, it } from 'bun:test';
import type { HookInput } from '@anthropic-ai/claude-agent-sdk';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { treeBash, treeEdit, treeSearch } from '../agent/claude/mcp/treeHooks.js';
import { ChatTree, deleteTrees, ownTree, reviveTree, savedTree, saveTree, treeInfo, treeRepo } from './chatTree.js';
import { sh, withoutPaseo } from './testRepo.js';

// What GitHub has as merged pull requests from the asked branch.
let merged: { number: number; headRefOid: string; commits: { oid: string }[] }[] = [];
withoutPaseo(() => JSON.stringify(merged));
afterEach(() => {
  merged = [];
});

function setup() {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'tree-')));
  const repo = path.join(root, 'shop');
  mkdirSync(path.join(repo, 'src'), { recursive: true });
  sh(root, 'init', '-q', '-b', 'main', repo);
  writeFileSync(path.join(repo, 'src/a.ts'), 'a');
  writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\n.env\n.mekk/\n');
  sh(repo, 'add', '.');
  sh(repo, 'commit', '-qm', 'init');
  mkdirSync(path.join(repo, 'node_modules/x'), { recursive: true });
  writeFileSync(path.join(repo, 'node_modules/x/i.js'), 'x');
  writeFileSync(path.join(repo, '.env'), 'KEY=1');
  mkdirSync(path.join(repo, '.mekk/specs'), { recursive: true });
  const errors: string[] = [];
  const said: string[] = [];
  const id = `s-${path.basename(root)}`;
  const make = (saved = { repo }) =>
    new ChatTree(saved, repo, {
      title: () => 'Fix the till',
      sessionId: () => id,
      changed: () => undefined,
      failed: (t) => void errors.push(t),
      kept: (t) => void said.push(t),
    });
  return { root, repo, tree: make(), errors, said, id };
}

const pre = (cwd: string, tool_name: string, tool_input: unknown) =>
  ({ hook_event_name: 'PreToolUse', cwd, tool_name, tool_input }) as HookInput;
// biome-ignore lint/suspicious/noExplicitAny: a hook's answer is a union of every hook's
const out = (r: unknown) => (r as any)?.hookSpecificOutput;

describe('treeRepo', () => {
  it('gives the main checkout, and nothing for a worktree, an empty repo, a plain folder or the skipped repo', async () => {
    const { root, repo } = setup();
    expect(await treeRepo(path.join(repo, 'src'))).toBe(repo);
    expect(await treeRepo(repo, repo)).toBeNull();
    sh(repo, 'worktree', 'add', '-q', path.join(root, 'wt'));
    expect(await treeRepo(path.join(root, 'wt'))).toBeNull();
    expect(await treeRepo(root)).toBeNull();
    sh(root, 'init', '-q', path.join(root, 'empty'));
    expect(await treeRepo(path.join(root, 'empty'))).toBeNull();
  });
});

describe('a chat in a git project', () => {
  it('makes no worktree while it reads, and one ready to work at its first edit', async () => {
    const { repo, tree, id } = setup();
    writeFileSync(path.join(repo, 'src/mine.ts'), 'not committed');
    expect(await treeBash(pre(repo, 'Bash', { command: 'git log && cat src/a.ts' }), tree)).toBeNull();
    expect(treeSearch(pre(repo, 'Grep', { pattern: 'a' }), tree)).toEqual({});
    expect(await treeEdit(pre(repo, 'Write', { file_path: path.join(repo, '.mekk/specs/x.md') }), tree)).toBeNull();
    expect(tree.dir).toBeUndefined();

    const r = out(await treeEdit(pre(repo, 'Edit', { file_path: path.join(repo, 'src/a.ts') }), tree));
    const dir = tree.dir as string;
    expect(r.permissionDecision).toBe('deny');
    expect(r.permissionDecisionReason).toContain(path.join(dir, 'src/a.ts'));
    expect(r.permissionDecisionReason).toContain('1 uncommitted file');
    expect(existsSync(path.join(dir, 'src/mine.ts'))).toBe(false);
    expect(readFileSync(path.join(dir, '.env'), 'utf8')).toBe('KEY=1');
    expect(existsSync(path.join(dir, 'node_modules/x/i.js'))).toBe(true);
    expect(lstatSync(path.join(dir, '.mekk')).isSymbolicLink()).toBe(true);
    expect(sh(dir, 'status', '--porcelain')).toBe('');
    expect(await treeInfo(dir, false)).toMatchObject({ branch: expect.stringMatching(/^chat\/fix-the-till-/) });
    await Bun.sleep(50);
    expect(savedTree(id)?.dir).toBe(dir);
    expect(treeSearch(pre(repo, 'Grep', { pattern: 'a', path: 'src' }), tree)).toMatchObject({
      hookSpecificOutput: { updatedInput: { path: path.join(dir, 'src') } },
    });
  });

  it('runs a command that may write in the worktree, and refuses one that names the shared checkout', async () => {
    const { repo, tree } = setup();
    const r = out(await treeBash(pre(path.join(repo, 'src'), 'Bash', { command: 'python3 fix.py' }), tree));
    const dir = tree.dir as string;
    expect(r.updatedInput.command).toBe(`cd '${path.join(dir, 'src')}' && python3 fix.py`);
    expect(r.permissionDecision).toBeUndefined();
    const bash = async (command: string, cwd = dir) => out(await treeBash(pre(cwd, 'Bash', { command }), tree));
    expect((await bash(`touch ${repo}/b`)).permissionDecision).toBe('deny');
    expect((await bash(`cd ${repo} && bun install`)).permissionDecision).toBe('deny');
    expect(await bash(`git -C ${repo} diff`)).toBeUndefined();
    expect(await bash(`cat x > ${repo}/.mekk/specs/x.md`)).toBeUndefined();
    expect(await bash(`git -C ${repo} merge --ff-only chat/x`)).toBeUndefined();
    expect((await bash(`git -C ${repo} merge --ff-only x; rm ${repo}/a`)).permissionDecision).toBe('deny');
    expect(await bash('touch b')).toBeUndefined();
    expect(await bash('touch b', `${repo}/.claude/worktrees/agent-1`)).toBeUndefined();
    expect(await bash(`touch ${repo}-other/b`)).toBeUndefined();
  });

  it('makes one worktree for two edits at once', async () => {
    const { tree } = setup();
    const [a, b] = await Promise.all([tree.ensure(), tree.ensure()]);
    expect(a).toBe(b as string);
  });

  it('removes the worktree once its commit is on the default branch, never before, and never with loose files', async () => {
    const { repo, tree } = setup();
    const dir = (await tree.ensure()) as string;
    writeFileSync(path.join(dir, 'src/b.ts'), 'b');
    await tree.tidy();
    expect(existsSync(dir)).toBe(true);
    sh(dir, 'add', '.');
    sh(dir, 'commit', '-qm', 'b');
    await tree.tidy();
    expect(existsSync(dir)).toBe(true);
    expect(await treeInfo(dir, false)).toMatchObject({ ahead: 1 });
    const branch = sh(dir, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
    sh(repo, 'merge', '-q', '--ff-only', branch);
    await tree.tidy();
    expect(existsSync(dir)).toBe(false);
    expect(sh(repo, 'branch', '--list', branch)).toBe('');
    // The next edit makes another, and the removed one's path is refused.
    const next = (await tree.ensure()) as string;
    expect(existsSync(next)).toBe(true);
    if (next !== dir) expect(tree.shared(path.join(dir, 'x'))).toBe(true);
  });

  it('stays when commits were made after its pull request merged, and says so once', async () => {
    const { tree, said } = setup();
    const dir = (await tree.ensure()) as string;
    const commit = (subject: string) => {
      sh(dir, 'commit', '-q', '--allow-empty', '-m', subject);
      return sh(dir, 'rev-parse', 'HEAD').trim();
    };
    const oid = commit('In the pull request');
    merged = [{ number: 7, headRefOid: oid, commits: [{ oid }] }];
    const late = commit('Late');
    commit('Later');
    await tree.tidy();
    await tree.tidy();
    expect(existsSync(dir)).toBe(true);
    expect(sh(dir, 'log', '-2', '--format=%s').trim()).toBe('Later\nLate');
    expect(said).toEqual([expect.stringContaining('2 commits that were made after it, so its worktree stays')]);
    sh(dir, 'reset', '-q', '--hard', `${late}^`);
    await tree.tidy();
    expect(existsSync(dir)).toBe(false);
  });

  it('stays with a changed .env, also when its chat is deleted', async () => {
    const { tree, id } = setup();
    const dir = (await tree.ensure()) as string;
    writeFileSync(path.join(dir, '.env'), 'KEY=2');
    await tree.tidy();
    expect(existsSync(dir)).toBe(true);
    await Bun.sleep(50);
    await deleteTrees([id]);
    expect(readFileSync(path.join(dir, '.env'), 'utf8')).toBe('KEY=2');
    expect(savedTree(id)?.dir).toBe(dir);
  });

  it('goes with a deleted chat, and what was not merged stays on its branch', async () => {
    const { repo, tree, id } = setup();
    const dir = (await tree.ensure()) as string;
    writeFileSync(path.join(dir, 'src/b.ts'), 'b');
    await Bun.sleep(50);
    await deleteTrees([id]);
    expect(existsSync(dir)).toBe(false);
    const { from } = savedTree(id) ?? {};
    expect(sh(repo, 'show', `${from}:src/b.ts`)).toBe('b');
    expect(existsSync(path.join(repo, 'src/b.ts'))).toBe(false);

    const own = await ownTree(repo, 'Till build');
    if (!own) throw new Error('no worktree');
    await saveTree(`${id}-b`, own.saved);
    writeFileSync(path.join(own.cwd, 'c.ts'), 'c');
    await deleteTrees([`${id}-b`]);
    expect(existsSync(own.cwd)).toBe(false);
    await reviveTree(savedTree(`${id}-b`) as never);
    expect(readFileSync(path.join(own.cwd, 'c.ts'), 'utf8')).toBe('c');
  });

  it('starts from commits that are not pushed yet', async () => {
    const { repo, tree } = setup();
    sh(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    sh(repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
    sh(repo, 'commit', '-q', '--allow-empty', '-m', 'local');
    const dir = (await tree.ensure()) as string;
    expect(sh(dir, 'log', '-1', '--format=%s').trim()).toBe('local');
  });

  it('says so and works in the shared folder when the worktree cannot be made', async () => {
    const { root, repo, tree, errors } = setup();
    writeFileSync(path.join(root, '.tries'), 'a file in the way');
    expect(await treeEdit(pre(repo, 'Edit', { file_path: path.join(repo, 'src/a.ts') }), tree)).toBeNull();
    expect(errors[0]).toContain('works in the shared folder');
    expect(await treeBash(pre(repo, 'Bash', { command: 'touch b' }), tree)).toBeNull();
  });

  it('gives a build its own folder from the start', async () => {
    const { repo } = setup();
    const made = await ownTree(path.join(repo, 'src'), 'Till build');
    expect(made?.cwd).toBe(path.join(made?.saved.dir as string, 'src'));
    expect(await ownTree(path.dirname(repo), 'x')).toBeNull();
  });
});
