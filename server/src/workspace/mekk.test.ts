import { afterAll, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gitEnv } from '../../../testing.js';
import { specCounts, listSpecs } from '../board/board.js';
import { newLists } from '../session/build/design/designFiles.js';
import { listSketches, readFileWithOriginal, writeFileText } from './files.js';
import { moveProject, onDisk, promptOnDisk } from './mekk.js';

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const git = (cwd: string, ...args: string[]) => {
  const run = Bun.spawnSync(['git', ...args], { cwd, env: gitEnv() });
  if (run.exitCode !== 0) throw new Error(run.stderr.toString());
  return run.stdout.toString();
};
const put = (file: string, text = 'x') => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
};
function project(files: Record<string, string>, repo = true) {
  const cwd = realpathSync(mkdtempSync(path.join(tmpdir(), 'mekk-project-')));
  dirs.push(cwd);
  if (repo) git(cwd, 'init', '-q');
  for (const [file, text] of Object.entries(files)) put(path.join(cwd, file), text);
  return cwd;
}
const idle = () => false;
const SPEC = '- [x] One\n- [ ] Two\n';
const DESIGN = '.agentview/designs/a/screens.json';

test('moves an ignored project folder and keeps it ignored, without touching .gitignore', async () => {
  const cwd = project({ '.gitignore': '.agentview/\n', '.agentview/specs/a.md': SPEC });
  for (let start = 0; start < 2; start++) {
    await moveProject(cwd, idle);
    expect(existsSync(`${cwd}/.agentview`)).toBe(false);
    expect(readFileSync(`${cwd}/.gitignore`, 'utf8')).toBe('.agentview/\n');
    expect(git(cwd, 'status', '--porcelain')).toBe('?? .gitignore\n');
  }
  expect(readFileSync(`${cwd}/.git/info/exclude`, 'utf8').match(/^\.mekk\/$/gm)).toHaveLength(1);
});

test('adds no ignore rule for a folder that git showed, or outside a repo', async () => {
  const cwd = project({ '.agentview/specs/a.md': SPEC });
  await moveProject(cwd, idle);
  expect(git(cwd, 'status', '--porcelain')).toBe('?? .mekk/\n');
  const plain = project({ '.agentview/specs/a.md': SPEC }, false);
  await moveProject(plain, idle);
  expect(existsSync(`${plain}/.mekk/specs/a.md`)).toBe(true);
});

test('leaves a folder alone that git tracks, or when both have files', async () => {
  const tracked = project({ '.agentview/specs/a.md': SPEC });
  git(tracked, 'add', '.');
  await moveProject(tracked, idle);
  expect(existsSync(`${tracked}/.mekk`)).toBe(false);
  const both = project({ '.agentview/specs/a.md': 'old', '.mekk/specs/a.md': 'new' });
  await moveProject(both, idle);
  expect(readFileSync(`${both}/.agentview/specs/a.md`, 'utf8')).toBe('old');
  expect(readFileSync(`${both}/.mekk/specs/a.md`, 'utf8')).toBe('new');
});

test('a project with a running build stays and is read and written in the old folder', async () => {
  const cwd = project({ '.agentview/specs/a.md': SPEC, '.agentview/sketches/s.html': 's', [DESIGN]: '{}' });
  // The build starts while git is asked.
  let asked = 0;
  await moveProject(cwd, () => asked++ > 0);
  expect(existsSync(`${cwd}/.mekk`)).toBe(false);
  expect(await specCounts(cwd, '.mekk/specs/a.md')).toEqual({ done: 1, total: 2 });
  expect(await listSpecs(cwd)).toEqual(['.agentview/specs/a.md']);
  expect((await listSketches(cwd)).map((s) => s.path)).toEqual(['.agentview/sketches/s.html']);
  expect(newLists(cwd, 0).map((l) => l.slug)).toEqual(['a']);
  expect(onDisk(`${cwd}/.mekk/specs/new.md`)).toBe(`${cwd}/.agentview/specs/new.md`);
  expect(promptOnDisk(cwd, 'Write .mekk/designs/b/m.v1.html. Then .mekk/specs/<slug>.md, not ~/.mekk/specs/x')).toBe(
    'Write .agentview/designs/b/m.v1.html. Then .agentview/specs/<slug>.md, not ~/.mekk/specs/x',
  );
});

test('a path stored before the move opens after it', async () => {
  const cwd = project({ '.agentview/specs/a.md': SPEC });
  await moveProject(cwd, idle);
  for (const stored of ['.agentview/specs/a.md', `${cwd}/.agentview/specs/a.md`]) {
    expect((await readFileWithOriginal(cwd, stored)).content).toBe(SPEC);
    expect(promptOnDisk(cwd, `Build ${stored}.`)).toBe(
      stored.startsWith('/') ? `Build ${stored}.` : 'Build .mekk/specs/a.md.',
    );
  }
  expect(await specCounts(cwd, '.agentview/specs/a.md')).toEqual({ done: 1, total: 2 });
  await writeFileText(cwd, '.agentview/specs/a.md', 'edited');
  expect(readFileSync(`${cwd}/.mekk/specs/a.md`, 'utf8')).toBe('edited');
  expect(existsSync(`${cwd}/.agentview`)).toBe(false);
});

test('with both folders a stored path opens where its file is', () => {
  const cwd = project({ '.agentview/designs/a/state.json': '{}', '.mekk/specs/b.md': SPEC });
  expect(onDisk(`${cwd}/.mekk/designs/a/.kept`)).toBe(`${cwd}/.agentview/designs/a/.kept`);
  expect(onDisk(`${cwd}/.agentview/specs/b.md`)).toBe(`${cwd}/.mekk/specs/b.md`);
});
