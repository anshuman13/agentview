import { describe, expect, it } from 'bun:test';
import { callTool } from './index.js';

const ctx = (startBuild?: (cwd: string, line: string, from?: string | null) => Promise<string>) => ({
  cwd: '/repo',
  chatId: 'c',
  provider: 'claude' as const,
  host: { setStatus: () => undefined, openFile: () => undefined, phoneAlarm: async () => '', startBuild },
});

describe('start_build', () => {
  it('refuses an unattended chat', async () => {
    let started = false;
    const out = await callTool(
      'start_build',
      { request: 'x' },
      {
        ...ctx(async () => {
          started = true;
          return 'n';
        }),
        unattended: true,
      },
    );
    expect(started).toBe(false);
    expect(out).toContain('cannot start builds');
  });
  it('needs something to build', async () => {
    expect(
      await callTool(
        'start_build',
        {},
        ctx(async () => 'n'),
      ),
    ).toBe('Give a request or a spec.');
  });
});
