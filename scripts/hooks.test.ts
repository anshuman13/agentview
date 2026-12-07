import { afterAll, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Runs the real hooks in a temp git repo with a temp HOME holding a denylist. Stub `bun` and `bunx` stand in for the
// format and lint steps of pre-commit, so only the private name check decides.
const root = mkdtempSync(join(tmpdir(), 'hooks-'));
const home = join(root, 'home');
const bin = join(root, 'bin');
const repo = join(root, 'repo');
for (const d of [join(home, '.agentview'), bin, repo]) mkdirSync(d, { recursive: true });
writeFileSync(join(home, '.agentview', 'denylist.txt'), 'Zorblax\nacme corp\n');
for (const stub of ['bun', 'bunx']) {
  writeFileSync(join(bin, stub), '#!/bin/sh\nexit 0\n');
  chmodSync(join(bin, stub), 0o755);
}
afterAll(() => rmSync(root, { recursive: true, force: true }));

const env = { HOME: home, PATH: `${bin}:/usr/bin:/bin`, GIT_CONFIG_NOSYSTEM: '1' };
const git = (...args: string[]) => Bun.spawnSync(['git', ...args], { cwd: repo, env });
git('init', '-q');

const hook = (name: string, args: string[] = [], extra: Record<string, string> = {}) =>
  Bun.spawnSync(['sh', join(import.meta.dir, name), ...args], { cwd: repo, env: { ...env, ...extra } }).exitCode;

const msg = (subject: string, extra: Record<string, string> = {}, body = '') => {
  const file = join(root, 'MSG');
  writeFileSync(file, `${subject}\n${body}# a comment line\n`);
  return hook('commit-msg', [file], extra);
};

// Stages exactly one file with the given path and content, on a fresh index.
const preCommit = (path: string, content: string) => {
  git('read-tree', '--empty');
  mkdirSync(join(repo, path, '..'), { recursive: true });
  writeFileSync(join(repo, path), content);
  git('add', path);
  return hook('pre-commit');
};

test('a clean subject passes', () => {
  expect(msg('Add the hooks test')).toBe(0);
});

test('the subject is at most 50 characters, one line and has no trailing period', () => {
  expect(msg('a'.repeat(50))).toBe(0);
  expect(msg('a'.repeat(51))).not.toBe(0);
  expect(msg('Add the hooks test', {}, '\nA body line\n')).not.toBe(0);
  expect(msg('Add the hooks test.')).not.toBe(0);
});

test('the limit counts characters, not bytes, outside a UTF-8 locale', () => {
  const subject = `Fix æøå ${'a'.repeat(41)}`;
  expect(subject.length).toBe(49);
  expect(msg(subject, { LC_ALL: 'C' })).toBe(0);
  expect(msg(`${subject}bb`, { LC_ALL: 'C' })).not.toBe(0);
});

test('a private name in the subject fails', () => {
  expect(msg('Fix the zorblax import')).not.toBe(0);
});

test('an en dash or a double hyphen clause separator in the subject fails', () => {
  expect(msg('Fix the import – again')).not.toBe(0);
  expect(msg('Fix the import -- again')).not.toBe(0);
  expect(msg('Pass --no-verify in the docs')).toBe(0);
});

test('a clean staged file passes', () => {
  expect(preCommit('notes/a.txt', 'plain words\n')).toBe(0);
});

test('a private name on an added line fails', () => {
  expect(preCommit('notes/b.txt', 'work for Acme Corp\n')).not.toBe(0);
});

test('a private name in an added path fails', () => {
  expect(preCommit('docs/zorblax/c.txt', 'plain words\n')).not.toBe(0);
});

test('a private name on an added line that starts with a plus fails', () => {
  expect(preCommit('notes/d.txt', '+ Zorblax\n')).not.toBe(0);
});
