import { describe, expect, it, vi } from 'bun:test';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openFileTool } from './openFile.js';

const root = mkdtempSync(path.join(tmpdir(), 'open-file-'));
const cwd = path.join(root, 'repo');
mkdirSync(path.join(cwd, 'render'), { recursive: true });
writeFileSync(path.join(cwd, 'render/all.tf'), 'x');
writeFileSync(path.join(root, 'outside.tf'), 'x');

const run = async (args: Record<string, unknown>) => {
  const openFile = vi.fn();
  const text = await openFileTool.handler(
    args as never,
    { cwd, chatId: null, provider: 'claude', host: { openFile } } as never,
  );
  return { text, openFile };
};

describe('open_file tool', () => {
  it('opens a file in the folder by its relative path, with the line', async () => {
    const { text, openFile } = await run({ path: path.join(cwd, 'render/all.tf'), line: 4 });
    expect(openFile).toHaveBeenCalledWith('render/all.tf', 4);
    expect(text).toBe('Opened render/all.tf in the editor');
  });

  it('opens a file outside the folder by its absolute path', async () => {
    const { openFile } = await run({ path: '../outside.tf' });
    expect(openFile).toHaveBeenCalledWith(path.join(root, 'outside.tf'), undefined);
  });

  it('refuses a folder or a missing file without opening anything', async () => {
    for (const p of ['render', 'nope.tf']) {
      const { text, openFile } = await run({ path: p });
      expect(text).toStartWith('No file at');
      expect(openFile).not.toHaveBeenCalled();
    }
  });
});
