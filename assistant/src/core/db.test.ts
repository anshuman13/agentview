import { expect, it } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

it('keeps the hub database in ASSISTANT_DIR, where the backup job and routes look', () => {
  const dir = path.join(os.tmpdir(), 'assistant-dir-probe');
  const run = Bun.spawnSync(
    ['bun', '-e', `import { DB_DIR } from '${path.join(import.meta.dir, 'db.ts')}'; console.log(DB_DIR)`],
    {
      env: { ...process.env, ASSISTANT_DIR: dir },
      stdout: 'pipe',
      timeout: 30_000,
    },
  );
  expect(run.stdout.toString().trim()).toBe(dir);
});

it('creates the folder of the database it opens, not the hub folder', async () => {
  const { DB_DIR, openDb } = await import('./db.ts');
  const dir = path.join(os.tmpdir(), `hub04-${process.pid}`, 'missing');
  try {
    openDb(path.join(dir, 'test.db')).close();
    expect(fs.existsSync(path.join(dir, 'test.db'))).toBe(true);
    expect(fs.existsSync(DB_DIR)).toBe(false);
  } finally {
    fs.rmSync(path.dirname(dir), { recursive: true, force: true });
  }
});
