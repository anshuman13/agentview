import { expect, it } from 'bun:test';
import os from 'node:os';

// A shell started by the live server (an agent chat) or by the hub (a job) carries variables that point at live state
// and ports. test-setup.ts must clear them, or tests open the live hub database, post real ntfy pushes or read
// ~/.codex. The probe runs this file again in a child with such variables set and reports what the preload left.
const LIVE = {
  ASSISTANT_DIR: '/live-hub',
  PORT: '7777',
  AGENTVIEW_PORT: '7777',
  AGENTVIEW_URL: 'http://127.0.0.1:7777',
  ASSISTANT_PORT: '7790',
  ASSISTANT_PUBLIC: 'http://localhost:7790',
  AGENTVIEW_NTFY: 'live-topic',
  AGENTVIEW_ROOTS: '/live-roots',
  CODEX_HOME: '/live-codex',
  PROJECT_DIR: '/live-project',
  AGENTVIEW_CHAT: 'live-chat',
  AGENTVIEW_HOST_SOCK: '/live.sock',
  AGENTVIEW_MCP: '{}',
  AGENTVIEW_DEV_WEB: 'http://localhost:5173',
};

if (process.env.TEST_SETUP_PROBE) {
  it('reports the environment after test-setup.ts', () => {
    const seen = Object.fromEntries(Object.keys(LIVE).map((k) => [k, process.env[k] ?? null]));
    console.log(`PROBE ${JSON.stringify(seen)}`);
  });
} else {
  it('clears the live variables a chat or hub job shell carries', () => {
    const run = Bun.spawnSync(['bun', 'test', import.meta.path], {
      cwd: import.meta.dir,
      env: { ...process.env, ...LIVE, TEST_SETUP_PROBE: '1' },
      timeout: 60_000,
    });
    const line = run.stdout.toString().match(/^PROBE (.*)$/m)?.[1];
    expect(line, run.stderr.toString()).toBeDefined();
    const seen = JSON.parse(line ?? '{}') as Record<string, string | null>;
    const { ASSISTANT_DIR, ...rest } = seen;
    expect(ASSISTANT_DIR?.startsWith(os.tmpdir())).toBe(true);
    expect(rest).toEqual(Object.fromEntries(Object.keys(rest).map((k) => [k, null])));
  });
}
