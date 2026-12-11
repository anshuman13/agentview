import { expect, test } from 'bun:test';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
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
      env: { ...process.env, HOME: state, STATE_DIR: state, ASSISTANT_DIR: '', TRAVEL_DIR: '' },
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

test('a daily transcripts tarball holds every transcript store', () => {
  const home = mkdtempSync(join(tmpdir(), 'backup-home-'));
  const state = join(home, '.agentview');
  try {
    mkdirSync(join(state, 'assistant'), { recursive: true });
    Bun.spawnSync(['sqlite3', join(state, 'assistant', 'assistant.db'), 'create table t(x)']);
    mkdirSync(join(state, 'transcripts', '-repo'), { recursive: true });
    writeFileSync(join(state, 'transcripts', '-repo', 'old.jsonl.gz'), 'x');
    mkdirSync(join(home, '.claude', 'projects', '-repo'), { recursive: true });
    writeFileSync(join(home, '.claude', 'projects', '-repo', 'a.jsonl'), '{}');
    mkdirSync(join(home, '.claude-alt', 'projects', '-repo'), { recursive: true });
    writeFileSync(join(home, '.claude-alt', 'projects', '-repo', 'b.jsonl'), '{}');
    mkdirSync(join(home, '.codex', 'sessions', '2026'), { recursive: true });
    writeFileSync(join(home, '.codex', 'sessions', '2026', 'c.jsonl'), '{}');
    writeFileSync(join(home, '.agentview-last.json'), '{}');
    const run = Bun.spawnSync(['zsh', join(import.meta.dir, 'backup.sh')], {
      env: { ...process.env, HOME: home, STATE_DIR: '', ASSISTANT_DIR: '', TRAVEL_DIR: '' },
      timeout: 60_000,
    });
    expect(run.stderr.toString()).toBe('');
    expect(run.exitCode).toBe(0);
    const backups = join(state, 'assistant', 'backups');
    const daily = readdirSync(backups).filter((f) => f.startsWith('transcripts-'));
    expect(daily).toHaveLength(1);
    const list = Bun.spawnSync(['tar', '-tzf', join(backups, daily[0] ?? '')])
      .stdout.toString()
      .split('\n');
    expect(list).toContain('./.claude/projects/-repo/a.jsonl');
    expect(list).toContain('./.claude-alt/projects/-repo/b.jsonl');
    expect(list).toContain('./.codex/sessions/2026/c.jsonl');
    expect(list).toContain('./.agentview-last.json');
    expect(list).toContain('./.agentview/transcripts/-repo/old.jsonl.gz');
    for (const dir of ['quarter', '']) {
      for (const f of readdirSync(join(backups, dir)).filter((n) => n.startsWith('state-'))) {
        const state = Bun.spawnSync(['tar', '-tzf', join(backups, dir, f)]).stdout.toString();
        expect(state).not.toContain('transcripts/');
      }
    }
  } finally {
    rmSync(home, { recursive: true });
  }
});

// Every ~/.agentview file the Sessions code keeps (pins, bin, nesting, sections and the rest), from its source.
const sessionStateFiles = () => {
  const root = join(import.meta.dir, '../../server/src');
  const names = new Set<string>();
  for (const dir of ['agent/claude/sessions', 'session'])
    for (const f of readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' }))
      if (f.endsWith('.ts') && !f.endsWith('.test.ts'))
        for (const m of readFileSync(join(root, dir, f), 'utf8').matchAll(/'\.agentview', '([\w.-]+\.json)'/g))
          names.add(m[1]);
  return [...names].sort();
};

test('both state tarballs hold every Sessions state file', () => {
  const files = sessionStateFiles();
  expect(files).toEqual(expect.arrayContaining(['bin.json', 'nested.json', 'pins.json', 'sections.json']));
  const state = mkdtempSync(join(tmpdir(), 'backup-sessions-'));
  try {
    mkdirSync(join(state, 'assistant'));
    Bun.spawnSync(['sqlite3', join(state, 'assistant', 'assistant.db'), 'create table t(x)']);
    for (const f of files) writeFileSync(join(state, f), '{}');
    const run = Bun.spawnSync(['zsh', join(import.meta.dir, 'backup.sh')], {
      env: { ...process.env, HOME: state, STATE_DIR: state, ASSISTANT_DIR: '', TRAVEL_DIR: '' },
      timeout: 60_000,
    });
    expect(run.exitCode).toBe(0);
    const backups = join(state, 'assistant', 'backups');
    const tgzs = [
      ...readdirSync(join(backups, 'quarter')).map((f) => join(backups, 'quarter', f)),
      ...readdirSync(backups)
        .filter((f) => f.startsWith('state-'))
        .map((f) => join(backups, f)),
    ];
    expect(tgzs).toHaveLength(2);
    for (const tgz of tgzs) {
      const list = Bun.spawnSync(['tar', '-tzf', tgz]).stdout.toString().split('\n');
      expect(files.filter((f) => !list.includes(`./${f}`))).toEqual([]);
    }
  } finally {
    rmSync(state, { recursive: true });
  }
});

test('a failed transcripts tarball leaves no daily marker, so the next run retries the day', () => {
  const home = mkdtempSync(join(tmpdir(), 'backup-retry-'));
  const state = join(home, '.agentview');
  const locked = join(home, '.claude', 'projects', '-repo', 'locked.jsonl');
  try {
    mkdirSync(join(state, 'assistant'), { recursive: true });
    Bun.spawnSync(['sqlite3', join(state, 'assistant', 'assistant.db'), 'create table t(x)']);
    mkdirSync(join(home, '.claude', 'projects', '-repo'), { recursive: true });
    writeFileSync(locked, '{}');
    chmodSync(locked, 0o000);
    const env = { ...process.env, HOME: home, STATE_DIR: '', ASSISTANT_DIR: '', TRAVEL_DIR: '' };
    const script = join(import.meta.dir, 'backup.sh');
    const backups = join(state, 'assistant', 'backups');
    const daily = (prefix: string) => readdirSync(backups).filter((f) => f.startsWith(prefix) && f.endsWith('.tgz'));
    expect(Bun.spawnSync(['zsh', script], { env, timeout: 60_000 }).exitCode).not.toBe(0);
    expect(daily('state-')).toEqual([]);
    chmodSync(locked, 0o644);
    const retry = Bun.spawnSync(['zsh', script], { env, timeout: 60_000 });
    expect(retry.stderr.toString()).toBe('');
    expect(retry.exitCode).toBe(0);
    expect(daily('transcripts-')).toHaveLength(1);
    expect(daily('state-')).toHaveLength(1);
  } finally {
    chmodSync(locked, 0o644);
    rmSync(home, { recursive: true });
  }
});

test('--local on a Mac without the hub writes dated state and transcripts and prunes by keepBackups', () => {
  const home = mkdtempSync(join(tmpdir(), 'backup-local-'));
  const state = join(home, '.agentview');
  const backups = join(state, 'backups');
  try {
    mkdirSync(join(state, 'transcripts'), { recursive: true });
    writeFileSync(join(state, 'pins.json'), '{}');
    mkdirSync(join(home, '.claude', 'projects', '-repo'), { recursive: true });
    writeFileSync(join(home, '.claude', 'projects', '-repo', 'a.jsonl'), '{}');
    mkdirSync(backups);
    // Four days old, past the 3 days: keepBackups keeps the newest of the ISO week and deletes the other.
    const fourDays = (Date.now() - 4 * 86_400_000) / 1000;
    for (const day of ['01', '02']) {
      writeFileSync(join(backups, `state-2020-01-${day}.tgz`), '');
      utimesSync(join(backups, `state-2020-01-${day}.tgz`), fourDays, fourDays);
    }
    const run = Bun.spawnSync(['zsh', join(import.meta.dir, 'backup.sh'), '--local'], {
      env: { ...process.env, HOME: home, STATE_DIR: '', ASSISTANT_DIR: '', TRAVEL_DIR: '', TZ: 'UTC' },
      timeout: 60_000,
    });
    expect(run.stderr.toString()).toBe('');
    expect(run.exitCode).toBe(0);
    // bun test runs in UTC and the script names files by its TZ, so both use UTC.
    const day = new Date().toISOString().slice(0, 10);
    const files = readdirSync(backups);
    expect(files).toEqual(
      expect.arrayContaining([`state-${day}.tgz`, `transcripts-${day}.tgz`, 'state-2020-01-02.tgz', 'quarter']),
    );
    expect(files).not.toContain('state-2020-01-01.tgz');
    expect(files.filter((f) => f.startsWith('assistant-'))).toEqual([]);
    const list = Bun.spawnSync(['tar', '-tzf', join(backups, `state-${day}.tgz`)])
      .stdout.toString()
      .split('\n');
    expect(list).toContain('./pins.json');
    expect(list.filter((f) => f.startsWith('./backups'))).toEqual([]);
  } finally {
    rmSync(home, { recursive: true });
  }
});

test('a run drops .tmp files a failed run left over an hour ago and keeps fresh ones', () => {
  const state = mkdtempSync(join(tmpdir(), 'backup-tmp-'));
  try {
    mkdirSync(join(state, 'assistant'));
    Bun.spawnSync(['sqlite3', join(state, 'assistant', 'assistant.db'), 'create table t(x)']);
    const backups = join(state, 'assistant', 'backups');
    const quarter = join(backups, 'quarter');
    mkdirSync(quarter, { recursive: true });
    const twoHours = (Date.now() - 2 * 3_600_000) / 1000;
    for (const old of [
      join(backups, 'transcripts-2026-01-01.tgz.tmp'),
      join(quarter, 'state-2026-01-01-0100.tgz.tmp'),
    ]) {
      writeFileSync(old, 'x');
      utimesSync(old, twoHours, twoHours);
    }
    writeFileSync(join(backups, 'transcripts-2026-01-02.tgz.tmp'), 'x');
    const run = Bun.spawnSync(['zsh', join(import.meta.dir, 'backup.sh')], {
      env: { ...process.env, HOME: state, STATE_DIR: state, ASSISTANT_DIR: '', TRAVEL_DIR: '' },
      timeout: 60_000,
    });
    expect(run.exitCode).toBe(0);
    const tmps = [...readdirSync(backups), ...readdirSync(quarter)].filter((f) => f.endsWith('.tmp'));
    expect(tmps).toEqual(['transcripts-2026-01-02.tgz.tmp']);
  } finally {
    rmSync(state, { recursive: true });
  }
});
