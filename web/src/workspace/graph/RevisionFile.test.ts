import { describe, expect, test } from 'bun:test';
import { indexRev, stepFile, stepFrom, stepHash } from './RevisionFile';

describe('stepHash', () => {
  const log = ['c3', 'c2', 'c1'];
  test('steps older and newer', () => {
    expect(stepHash(log, 'c2', 1)).toBe('c1');
    expect(stepHash(log, 'c2', -1)).toBe('c3');
  });
  test('stops at either end and for an unknown hash', () => {
    expect(stepHash(log, 'c1', 1)).toBeNull();
    expect(stepHash(log, 'c3', -1)).toBeNull();
    expect(stepHash(log, 'x', 1)).toBeNull();
    expect(stepHash([], 'c1', -1)).toBeNull();
  });
});

describe('stepFile', () => {
  test('older follows the rename to the old path', () => {
    const rev = { hash: 'c2', path: 'src/b.ts', from: 'a.ts', base: 'c1' };
    expect(stepFile([{ path: 'a.ts', status: 'M', add: 1, del: 0 }], rev, 1)).toEqual({ path: 'a.ts' });
  });
  test('older keeps the rename of the older commit', () => {
    const rev = { hash: 'c3', path: 'b.ts', base: 'c2' };
    const files = [{ path: 'b.ts', from: 'a.ts', status: 'R', add: 0, del: 0 }];
    expect(stepFile(files, rev, 1)).toEqual({ path: 'b.ts', from: 'a.ts' });
  });
  test('newer finds the commit that renamed the path away', () => {
    const rev = { hash: 'c1', path: 'a.ts', base: null };
    const files = [
      { path: 'a.ts', status: 'A', add: 1, del: 0 },
      { path: 'b.ts', from: 'a.ts', status: 'R', add: 0, del: 0 },
    ];
    expect(stepFile(files, rev, -1)).toEqual({ path: 'b.ts', from: 'a.ts' });
  });
  test('keeps the path without a matching row', () => {
    expect(stepFile([], { hash: 'c1', path: 'a.ts', base: null }, -1)).toEqual({ path: 'a.ts' });
  });
});

describe('indexRev', () => {
  test('a staged file is the index against HEAD, titled Index', () => {
    expect(indexRev('src/a.ts')).toEqual({ hash: 'INDEX', path: 'src/a.ts', base: 'HEAD', label: 'Index' });
  });
});

describe('stepFrom', () => {
  const log = ['c3', 'c2', 'c1'];
  test('Previous from the working file opens its newest commit, or HEAD first when it has changes', () => {
    expect(stepFrom(log, 'file', 1)).toBe('c3');
    expect(stepFrom(log, 'file', 1, true)).toBe('head');
    expect(stepFrom(log, 'head', 1)).toBe('c3');
    expect(stepFrom([], 'file', 1)).toBeNull();
  });
  test('Next from the newest commit or HEAD goes back to the working file', () => {
    expect(stepFrom(log, 'c3', -1)).toBe('file');
    expect(stepFrom(log, 'head', -1)).toBe('file');
    expect(stepFrom(log, 'file', -1)).toBeNull();
  });
  test('between commits it steps like stepHash', () => {
    expect(stepFrom(log, 'c2', 1)).toBe('c1');
    expect(stepFrom(log, 'c2', -1)).toBe('c3');
    expect(stepFrom(log, 'c1', 1)).toBeNull();
  });
});
