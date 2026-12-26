import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'bun:test';
import type { ScanHealth } from '../../../shared/hub/types.js';
import { rememberAccount } from '../agent/claude/accounts.js';
import { claudeLogins, noteSignIn, signInState } from '../agent/claude/signIn.js';
import { claudeSession } from '../agent/claude/testSession.js';
import { stubEnv, unstubAllEnvs } from '../../../testing.js';
import { STATE_DIR } from '../config.js';
import { shellPath } from '../settings.js';
import { hubScans } from '../integrations/assistant.js';
import { setupRows, type Setup } from './setup.js';

const login = (dir: string) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, '.claude.json'), JSON.stringify({ oauthAccount: {} }));
};
const MAIN = process.env.CLAUDE_CONFIG_DIR ?? '';
const refusal = { type: 'assistant', error: 'authentication_failed', message: { content: [] } };
const good = { type: 'result', subtype: 'success', is_error: false, usage: { output_tokens: 5 } };

const allOk = (over: Partial<Setup> = {}): Setup => ({
  logins: [
    { id: 'claude:main', name: 'The Personal Claude account', state: 'in', run: null },
    { id: 'codex', name: 'Codex', state: 'none', run: null },
  ],
  folder: { found: true, root: '/tmp/work' },
  hub: { state: 'ok', here: true, scans: [{ scan: 'slack', ok: 5 }], paused: [] },
  phone: true,
  ...over,
});
const faulty = (over: Partial<Setup> = {}) => setupRows(allOk(over)).filter((r) => r.state !== 'ok');
const scans = (list: ScanHealth[], paused: string[] = []) =>
  faulty({ hub: { state: 'ok', here: true, scans: list, paused } });

afterAll(unstubAllEnvs);

describe('Claude sign-in', () => {
  beforeEach(() => {
    rmSync(path.join(STATE_DIR, 'claude-signin.json'), { force: true });
    login(MAIN);
    login(process.env.AGENTVIEW_ALT_CLAUDE ?? '');
  });

  it('is lost after a refused turn and back after the next good one, for that account only', () => {
    expect([signInState('main'), signInState('alt'), signInState('alt2')]).toEqual(['in', 'in', 'none']);
    noteSignIn('alt', refusal);
    // The turn a refusal ends also reads success, and a command the CLI answers itself has no output tokens.
    noteSignIn('alt', { ...good, is_error: true });
    noteSignIn('alt', { ...good, usage: { output_tokens: 0 } });
    noteSignIn('main', good);
    expect([signInState('main'), signInState('alt')]).toEqual(['in', 'lost']);
    noteSignIn('alt', good);
    expect(signInState('alt')).toBe('in');
  });

  it('is back at once after signing in again', async () => {
    noteSignIn('alt', refusal);
    noteSignIn('alt2', refusal);
    (await claudeLogins()).find((l) => l.id === 'claude:alt')?.run?.done();
    expect([signInState('alt'), signInState('alt2')]).toEqual(['in', 'lost']);
  });

  it('a login that is gone is lost only when chats have used the account', () => {
    rmSync(path.join(MAIN, '.claude.json'));
    expect(signInState('main')).toBe('none');
    rememberAccount('s1', 'main');
    expect(signInState('main')).toBe('lost');
  });

  it('counts for the account the process ran on, also after the chat moved to another', async () => {
    const s = claudeSession('/tmp/project', undefined, false, 'alt');
    const driver = s.driver as unknown as { account: string; q: unknown; consume: () => Promise<void> };
    driver.q = (async function* () {
      driver.account = 'main';
      yield refusal;
    })();
    await driver.consume();
    expect([signInState('main'), signInState('alt')]).toEqual(['in', 'lost']);
  });
});

describe('setup rows', () => {
  it('has no faulty row when all is ok, also with providers never set up', () => {
    expect(faulty()).toEqual([]);
    const [claude, codex] = allOk().logins;
    expect(
      faulty({
        logins: [
          { ...claude, state: 'none' },
          { ...codex, state: 'in' },
        ],
      }),
    ).toEqual([]);
  });

  it('asks for a Claude sign-in when no provider works', () => {
    const logins = allOk().logins.map((l) => ({ ...l, state: 'none' as const }));
    expect(faulty({ logins })).toMatchObject([{ id: 'claude:main', state: 'missing' }]);
  });

  it('gives a faulty row one sentence and one action', () => {
    const rows = faulty({
      logins: allOk().logins.map((l) => ({ ...l, state: 'lost' as const })),
      folder: { found: false, root: '/tmp/work' },
      hub: { state: 'failing', here: false, scans: [], paused: [] },
      phone: false,
    });
    expect(rows.map((r) => [r.id, r.state, r.action?.kind, r.action?.value])).toEqual([
      ['claude:main', 'expired', 'signin', 'claude:main'],
      ['codex', 'expired', 'signin', 'codex'],
      ['folder', 'missing', 'terminal', 'mkdir -p /tmp/work && open /tmp/work'],
      ['hub', 'failing', 'recheck', ''],
      ['phone', 'missing', 'page', 'macs'],
    ]);
  });

  it('lists scans that failed since their last success or stalled, not ones held at a usage limit', () => {
    const rows = scans(
      [
        { scan: 'calendar:personal', ok: 1, failed: 2, error: 'connector not signed in\nat line 3' },
        { scan: 'calendar:work', ok: 1, failed: 2, error: 'no answer' },
        { scan: 'gmail', ok: 3, failed: 2, error: 'old' },
        { scan: 'slack', ok: 1, stalled: 2 },
        { scan: 'donecheck:work', ok: 1, stalled: 2 },
        { scan: 'donecheck:personal', missing: true },
      ],
      ['donecheck'],
    );
    expect(rows).toEqual([
      {
        id: 'scan:calendar:personal',
        state: 'expired',
        text: 'The personal calendar needs you to sign in',
        action: { label: 'Sign in', kind: 'connectors', value: 'main' },
      },
      {
        id: 'scan:calendar:work',
        state: 'failing',
        text: 'The work calendar does not sync: no answer',
        action: { label: 'Reconnect', kind: 'connectors', value: 'alt' },
      },
      {
        id: 'scan:slack',
        state: 'failing',
        text: 'The Slack scan has stopped',
        action: { label: 'Try again', kind: 'post', value: '/api/assistant/scan?name=slack' },
      },
    ]);
  });

  it('leaves out a scan error that holds a secret', () => {
    const [row] = scans([{ scan: 'gmail', failed: 2, error: 'GET https://ola:hunter22@mail.example failed' }]);
    expect(row.text).toBe('The Gmail scan failed');
  });
});

it('quotes a folder for the shell', () => {
  expect(shellPath(`${process.env.HOME}/my code`)).toBe(`~/'my code'`);
  expect(shellPath("/tmp/it's")).toBe(`'/tmp/it'\\''s'`);
});

it('reads the scans from the hub without its rows', async () => {
  const asked: string[] = [];
  const hub = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: (req) => {
      const { pathname, search } = new URL(req.url);
      asked.push(pathname + search);
      if (pathname === '/health') return Response.json({ ok: true, version: 7 });
      return Response.json({ version: 7, changes: [], scans: [{ scan: 'slack', ok: 1 }], paused: [{ scan: 'slack' }] });
    },
  });
  stubEnv('ASSISTANT_HUB', `http://127.0.0.1:${hub.port}`);
  try {
    expect(await hubScans()).toEqual({ scans: [{ scan: 'slack', ok: 1 }], paused: ['slack'] });
    expect(asked).toEqual(['/health', '/changes?since=7&full=1']);
  } finally {
    await hub.stop(true);
  }
});
