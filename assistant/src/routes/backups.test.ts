import { expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { backupFiles } from './backups.js';

it('lists no backups when the backups folder is not there yet', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'hub06-'));
  try {
    expect(backupFiles(path.join(dir, 'backups'))).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
