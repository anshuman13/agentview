import { afterEach, describe, expect, it, vi } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../testing';
import { bufferKey, getBuffer, setBuffer } from '../editor/buffers';
import { EMPTY_SEARCH } from './SearchForm';
import { replaceInFiles, undoReplace } from './searchReplace';

const search = { ...EMPTY_SEARCH, q: 'foo', replace: 'bar', replacing: true };

// A disk of files behind /api/file: a PUT with a stale mtime answers 409, as the server does.
function stubDisk(files: Record<string, string>) {
  const mtimes: Record<string, number> = Object.fromEntries(Object.keys(files).map((p) => [p, 1]));
  const puts: { path: string; body: string }[] = [];
  stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const q = new URL(url, 'http://x').searchParams;
      const path = q.get('path') ?? '';
      if (init?.method !== 'PUT') return Response.json({ content: files[path], mtime: mtimes[path] });
      if (q.get('mtime') && Number(q.get('mtime')) !== mtimes[path]) return new Response('', { status: 409 });
      files[path] = String(init.body);
      puts.push({ path, body: files[path] });
      mtimes[path]++;
      return Response.json({ mtime: mtimes[path] });
    }),
  );
  return { files, mtimes, puts };
}

afterEach(() => {
  unstubAllGlobals();
  setBuffer(bufferKey('c', 'dirty.ts'), null);
});

describe('undoReplace', () => {
  it('writes replaced files back and sets buffers back', async () => {
    const disk = stubDisk({ 'a.ts': 'foo\r\nfoo\r\n', 'b.ts': 'x foo' });
    setBuffer(bufferKey('c', 'dirty.ts'), { text: 'foo typed', mtime: 1 });
    const r = await replaceInFiles(
      ['a.ts', 'b.ts', 'dirty.ts'].map((path) => ({ path, lines: null })),
      search,
      'c',
    );
    expect(r).toEqual({ done: 3, skipped: [] });
    expect(disk.files).toEqual({ 'a.ts': 'bar\r\nbar\r\n', 'b.ts': 'x bar' });
    expect(getBuffer(bufferKey('c', 'dirty.ts'))?.text).toBe('bar typed');

    expect(await undoReplace()).toEqual({ restored: 3, skipped: [] });
    expect(disk.files).toEqual({ 'a.ts': 'foo\r\nfoo\r\n', 'b.ts': 'x foo' });
    expect(getBuffer(bufferKey('c', 'dirty.ts'))?.text).toBe('foo typed');
    expect(await undoReplace()).toBeNull();
  });

  it('skips a file or buffer changed since the replace', async () => {
    const disk = stubDisk({ 'a.ts': 'foo', 'b.ts': 'foo' });
    setBuffer(bufferKey('c', 'dirty.ts'), { text: 'foo' });
    await replaceInFiles(
      ['a.ts', 'b.ts', 'dirty.ts'].map((path) => ({ path, lines: null })),
      search,
      'c',
    );
    disk.files['b.ts'] = 'bar edited';
    disk.mtimes['b.ts']++;
    setBuffer(bufferKey('c', 'dirty.ts'), { text: 'bar edited' });

    expect(await undoReplace()).toEqual({ restored: 1, skipped: ['b.ts', 'dirty.ts'] });
    expect(disk.files).toEqual({ 'a.ts': 'foo', 'b.ts': 'bar edited' });
    expect(getBuffer(bufferKey('c', 'dirty.ts'))?.text).toBe('bar edited');
  });

  it('undoes the last replace first', async () => {
    const disk = stubDisk({ 'a.ts': 'foo foo' });
    await replaceInFiles([{ path: 'a.ts', lines: null }], { ...search, q: 'foo foo', replace: 'foo bar' }, 'c');
    await replaceInFiles([{ path: 'a.ts', lines: null }], search, 'c');
    expect(disk.files['a.ts']).toBe('bar bar');
    await undoReplace();
    expect(disk.files['a.ts']).toBe('foo bar');
    await undoReplace();
    expect(disk.files['a.ts']).toBe('foo foo');
    expect(disk.puts.length).toBe(4);
  });
});
