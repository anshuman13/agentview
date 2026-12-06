import { describe, expect, it } from 'bun:test';
import { callTool } from './index.js';

const ctx = (startBuild?: (cwd: string, line: string, from?: string | null) => Promise<string>) => ({
  cwd: '/repo',
  chatId: 'c',
  provider: 'claude' as const,
  host: { setStatus: () => undefined, openFile: () => undefined, phoneAlarm: async () => '', startBuild },
});

describe('start_build', () => {
  it('opens a build chat with the /build line', async () => {
    const calls: string[][] = [];
    const out = await callTool(
      'start_build',
      { request: 'add  dark\nmode', auto: true, until: '6:30' },
      ctx(async (cwd, line) => {
        calls.push([cwd, line]);
        return 'n1';
      }),
    );
    expect(calls).toEqual([['/repo', '/build auto until 6:30 add dark mode']]);
    expect(out).toContain('new chat (n1)');
  });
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
  it('passes the calling chat', async () => {
    let caller: string | null | undefined;
    await callTool(
      'start_build',
      { request: 'x' },
      ctx(async (_, __, from) => {
        caller = from;
        return 'n';
      }),
    );
    expect(caller).toBe('c');
  });
  it('takes a spec relative to the folder or absolute', async () => {
    const lines: string[] = [];
    const host = ctx(async (_, line) => {
      lines.push(line);
      return 'n';
    });
    await callTool('start_build', { spec: '/p/.agentview/specs/x.md', folder: '/p' }, host);
    await callTool('start_build', { spec: 'notes.txt' }, host);
    expect(lines).toEqual(['/build .agentview/specs/x.md']);
  });
  it('says so when the build was not started', async () => {
    expect(
      await callTool(
        'start_build',
        { request: 'x' },
        ctx(async () => {
          throw new Error('weekly usage is 96%, and builds stop at 95%');
        }),
      ),
    ).toBe('Build not started: weekly usage is 96%, and builds stop at 95%');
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
