import { afterEach, beforeEach, expect, test } from 'bun:test';
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Runs the real scripts in a temp checkout. Stubs in PATH stand in for the disk tools: `diskutil` makes the volume a
// folder and `mount` lists it once `mounted` exists.
let root = '';
let target = '';
let volume = '';

const stub = (name: string, body: string) => {
  writeFileSync(join(root, 'bin', name), `#!/bin/sh\n${body}\n`);
  chmodSync(join(root, 'bin', name), 0o755);
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ram-target-'));
  target = join(root, 'repo/desktop/target');
  volume = join(root, 'volume');
  for (const d of ['bin', 'home/.agentview', 'repo/.git', 'repo/scripts', 'repo/desktop/target'])
    mkdirSync(join(root, d), { recursive: true });
  for (const s of ['ram-target.sh', 'prune-target.sh']) cpSync(join(import.meta.dir, s), join(root, 'repo/scripts', s));
  writeFileSync(join(root, 'home/.agentview/ram-target'), '');
  writeFileSync(join(target, 'old'), 'built on the SSD');
  stub('sysctl', 'echo 51539607552');
  stub('memory_pressure', 'echo "System-wide memory free percentage: 80%"');
  stub('hdiutil', '[ "$1" = detach ] || echo "/dev/disk99   "');
  stub('diskutil', `mkdir -p "${volume}" && touch "${root}/mounted"`);
  stub('mount', `[ ! -e "${root}/mounted" ] || echo "/dev/disk99 on ${volume} (apfs, local)"`);
  stub('pgrep', 'exit 1');
  stub('df', 'printf "head\\n/dev/disk99 10240 10 10230\\n"');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const run = (script: string, env: Record<string, string> = {}) =>
  Bun.spawnSync(['sh', join(root, 'repo/scripts', script)], {
    env: { HOME: join(root, 'home'), PATH: `${join(root, 'bin')}:/usr/bin:/bin`, RAM_TARGET_VOLUME: volume, ...env },
  }).stderr.toString();
const isLink = () => lstatSync(target).isSymbolicLink();

test('the target becomes a link to the memory disk and the SSD folder is kept aside', () => {
  expect(run('ram-target.sh')).toBe('');
  expect(readlinkSync(target)).toBe(join(volume, 'target'));
  expect(existsSync(join(root, 'repo/desktop/target.ssd/old'))).toBe(true);
});

test('after a restart the disk is made again behind the same link', () => {
  run('ram-target.sh');
  rmSync(volume, { recursive: true });
  rmSync(join(root, 'mounted'));
  run('ram-target.sh');
  expect(isLink()).toBe(true);
  expect(existsSync(target)).toBe(true);
});

test('a Mac without the file and a worktree keep their folder', () => {
  rmSync(join(root, 'repo/.git'), { recursive: true });
  writeFileSync(join(root, 'repo/.git'), 'gitdir: elsewhere');
  run('ram-target.sh');
  expect(isLink()).toBe(false);
  rmSync(join(root, 'repo/.git'));
  mkdirSync(join(root, 'repo/.git'));
  rmSync(join(root, 'home/.agentview/ram-target'));
  run('ram-target.sh');
  expect(isLink()).toBe(false);
});

test.each([
  ['sysctl', 'echo 17179869184', 'less than 32 GB'],
  ['memory_pressure', 'echo "System-wide memory free percentage: 10%"', 'less than 14 GB'],
  ['hdiutil', 'exit 1', 'could not be made'],
  ['diskutil', 'exit 1', 'could not be formatted'],
])('when %s fails it says so and brings the SSD folder back', (tool, body, says) => {
  run('ram-target.sh');
  rmSync(volume, { recursive: true });
  rmSync(join(root, 'mounted'));
  stub(tool, body);
  expect(run('ram-target.sh')).toContain(says);
  expect(isLink()).toBe(false);
  expect(existsSync(join(target, 'old'))).toBe(true);
});

test('a running compile keeps its folder', () => {
  stub('pgrep', 'echo 1');
  expect(run('ram-target.sh')).toContain('a compile is running');
  expect(isLink()).toBe(false);
});

test('pruning empties the folder behind the link, but not under a running compile', () => {
  run('ram-target.sh');
  writeFileSync(join(target, 'big'), 'x');
  stub('du', 'printf "8001\\ttarget/"');
  stub('pgrep', 'echo 1');
  run('prune-target.sh');
  expect(existsSync(join(target, 'big'))).toBe(true);
  stub('pgrep', 'exit 1');
  run('prune-target.sh');
  expect(readdirSync(join(volume, 'target'))).toEqual([]);
  expect(isLink()).toBe(true);
});

test('the limit is 8 GB behind a link and 15 GB on the SSD', () => {
  stub('du', 'printf "9000\\ttarget/"');
  stub('pgrep', 'echo 1');
  expect(run('prune-target.sh')).toBe('');
  rmSync(target, { recursive: true });
  mkdirSync(volume);
  symlinkSync(volume, target);
  expect(run('prune-target.sh')).toContain('9000 MB');
});
