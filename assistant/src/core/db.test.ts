import { expect, it } from 'bun:test';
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
