import { expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = join(import.meta.dir, 'restore.sh');
const hubId = (file: string) => {
  const db = new Database(file, { readonly: true });
  try {
    return (db.prepare("SELECT value FROM meta WHERE key = 'hub'").get() as { value: string } | null)?.value;
  } finally {
    db.close();
  }
};

// Runs a hub sync in a child bun with ASSISTANT_DIR set, since config.ts reads it once at import.
const hub = (dir: string, code: string) => {
  const run = Bun.spawnSync(['bun', '-e', code], {
    cwd: join(import.meta.dir, '..'),
    env: { ...process.env, ASSISTANT_DIR: dir },
    timeout: 60_000,
  });
  if (run.exitCode !== 0) throw new Error(run.stderr.toString());
  return JSON.parse(run.stdout.toString());
};
const writes = (n: number) => `
  import { openDb, getMeta } from './src/core/db.ts';
  import { applyChanges, pullChanges } from './src/core/sync.ts';
  const db = openDb();
  for (let i = 0; i < ${n}; i++)
    applyChanges(db, [{ table: 'items', id: 'i' + Math.random(), profile: 'work', updated_at: 1000, fields: { title: 't' } }]);
  console.log(JSON.stringify({ hub: getMeta(db, 'hub'), head: pullChanges(db, 0, 1e6).version }));
  db.close();`;

test('a restored hub has a new id, so a device saved past the backup pulls everything again', () => {
  const dir = mkdtempSync(join(tmpdir(), 'restore-'));
  try {
    const first = hub(dir, writes(900));
    const backup = join(dir, 'backups-assistant.db');
    new Database(join(dir, 'assistant.db')).run(`VACUUM INTO '${backup}'`);
    const saved = hub(dir, writes(50));
    expect(saved).toEqual({ hub: first.hub, head: 950 });
    writeFileSync(join(dir, 'assistant.db-wal'), 'stale');

    const run = Bun.spawnSync(['zsh', script, backup], {
      env: { ...process.env, ASSISTANT_DIR: dir, ASSISTANT_PORT: '1' },
      timeout: 60_000,
    });
    expect(run.stderr.toString()).toBe('');
    expect(run.exitCode).toBe(0);
    expect(existsSync(join(dir, 'assistant.db-wal'))).toBe(false);
    const aside = readdirSync(dir).filter((f) => f.startsWith('assistant.db.before-restore-'));
    expect(aside.filter((f) => /-\d{6}(-wal)?$/.test(f))).toHaveLength(2);
    expect(hubId(join(dir, 'assistant.db'))).toBeUndefined();

    const after = hub(dir, writes(60));
    expect(after.head).toBe(1010);
    expect(after.hub).not.toBe(saved.hub);
    const pull = (since: number) =>
      hub(
        dir,
        `import { openDb } from './src/core/db.ts'; import { pullChanges } from './src/core/sync.ts';
         console.log(JSON.stringify(pullChanges(openDb(), ${since}, 1e6).changes.length));`,
      );
    // The phone, saved at 950 under the old id, drops its cache and pulls from 0.
    expect(pull(0)).toBe(960);
    // The browser ignores the id and asks for since=950: every row written after the restore is past it.
    expect(pull(950)).toBe(60);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('refuses while the hub answers and leaves the database alone', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'restore-live-'));
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => Response.json({ ok: true }) });
  try {
    writeFileSync(join(dir, 'assistant.db'), 'live');
    writeFileSync(join(dir, 'backup.db'), 'old');
    // Spawned async: a sync spawn would block this process's stub hub from answering.
    const run = Bun.spawn(['zsh', script, join(dir, 'backup.db')], {
      env: { ...process.env, ASSISTANT_DIR: dir, ASSISTANT_PORT: String(server.port) },
      stderr: 'pipe',
      timeout: 60_000,
    });
    expect(await run.exited).not.toBe(0);
    expect(await new Response(run.stderr).text()).toContain('stop the hub');
    expect(readdirSync(dir).sort()).toEqual(['assistant.db', 'backup.db']);
  } finally {
    server.stop(true);
    rmSync(dir, { recursive: true });
  }
});
