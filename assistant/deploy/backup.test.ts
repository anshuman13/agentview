import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('both state tarballs hold finance/', () => {
  const state = mkdtempSync(join(tmpdir(), 'backup-'));
  try {
    mkdirSync(join(state, 'assistant'));
    Bun.spawnSync(['sqlite3', join(state, 'assistant', 'assistant.db'), 'create table t(x)']);
    writeFileSync(join(state, 'assistant.db'), '');
    mkdirSync(join(state, 'finance', 'uploads'), { recursive: true });
    mkdirSync(join(state, 'finance', 'history'));
    writeFileSync(join(state, 'finance', 'market.json'), '{}');
    writeFileSync(join(state, 'finance', 'history', 'NVDA.json'), '[]');
    writeFileSync(join(state, 'finance', 'world.json'), '{}');
    writeFileSync(join(state, 'finance', 'history', 'EQNR.OSE.json'), '[]');
    writeFileSync(join(state, 'finance', 'finance.json'), '{}');
    writeFileSync(join(state, 'finance', 'personal.json'), '{}');
    mkdirSync(join(state, 'finance', 'payslips', 'text'), { recursive: true });
    writeFileSync(join(state, 'finance', 'payslips', 'text', '2026-01.txt'), 'Bruto');
    writeFileSync(join(state, 'finance', 'uploads', '2026-11-28-statement.csv'), 'Statement,Header');
    const run = Bun.spawnSync(['zsh', join(import.meta.dir, 'backup.sh')], {
      env: { ...process.env, STATE_DIR: state, ASSISTANT_DIR: '', TRAVEL_DIR: '' },
      timeout: 60_000,
    });
    expect(run.stderr.toString()).toBe('');
    expect(run.exitCode).toBe(0);
    const backups = join(state, 'assistant', 'backups');
    const quarter = readdirSync(join(backups, 'quarter')).map((f) => join(backups, 'quarter', f));
    const daily = readdirSync(backups)
      .filter((f) => f.startsWith('state-'))
      .map((f) => join(backups, f));
    expect(quarter).toHaveLength(1);
    expect(daily).toHaveLength(1);
    for (const tgz of [...quarter, ...daily]) {
      const list = Bun.spawnSync(['tar', '-tzf', tgz]).stdout.toString().split('\n');
      expect(list).toContain('./finance/finance.json');
      expect(list).toContain('./finance/personal.json');
      expect(list).toContain('./finance/payslips/text/2026-01.txt');
      expect(list).toContain('./finance/uploads/2026-11-28-statement.csv');
      expect(list).toContain('./finance/market.json');
      expect(list).toContain('./finance/history/NVDA.json');
      expect(list).toContain('./finance/world.json');
      expect(list).toContain('./finance/history/EQNR.OSE.json');
    }
  } finally {
    rmSync(state, { recursive: true });
  }
});
