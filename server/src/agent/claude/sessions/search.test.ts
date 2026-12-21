import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'bun:test';
import { searchChats, searchMessages } from './search.js';

const root = mkdtempSync(path.join(os.tmpdir(), 'agentview-search-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const line = (o: object) => JSON.stringify(o);

describe('searchMessages', () => {
  it('finds prompts and replies holding every word, newest first, skipping tool output and meta lines', async () => {
    const dir = path.join(root, 'projects', '-repo');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path.join(dir, 'a.jsonl'),
      [
        line({
          type: 'user',
          sessionId: 'a',
          timestamp: '2026-11-01T10:00:00Z',
          message: { content: 'Fix the Retry logic in the importer' },
        }),
        line({
          type: 'assistant',
          sessionId: 'a',
          timestamp: '2026-11-02T10:00:00Z',
          message: {
            content: [
              { type: 'text', text: 'The importer retry now waits 2 s.' },
              { type: 'tool_use', name: 'Bash' },
            ],
          },
        }),
        line({
          type: 'user',
          sessionId: 'a',
          timestamp: '2026-11-03T10:00:00Z',
          message: { content: [{ type: 'tool_result', content: 'importer retry output' }] },
        }),
        line({
          type: 'user',
          sessionId: 'a',
          isMeta: true,
          timestamp: '2026-11-04T10:00:00Z',
          message: { content: 'importer retry meta' },
        }),
        line({
          type: 'user',
          sessionId: 'a',
          timestamp: '2026-11-05T10:00:00Z',
          message: { content: 'only the importer' },
        }),
      ].join('\n'),
    );
    const hits = await searchMessages('retry importer', root);
    expect(hits.map((h) => [h.role, h.text])).toEqual([
      ['assistant', 'The importer retry now waits 2 s.'],
      ['user', 'Fix the Retry logic in the importer'],
    ]);
    expect(await searchMessages('nothing here', root)).toEqual([]);
  });
});

describe('searchChats', () => {
  const work = '/srv/repo';
  const personal = path.join(os.homedir(), 'workspace_personal', 'notes');
  const msg = (sessionId: string, cwd: string, at: string, text: string, type = 'user') =>
    line({ type, sessionId, cwd, timestamp: at, message: { content: text } });
  const chat = (dir: string, id: string, lines: string[]) => {
    mkdirSync(path.join(dir, 'projects', '-p'), { recursive: true });
    writeFileSync(path.join(dir, 'projects', '-p', `${id}.jsonl`), lines.join('\n'));
  };
  const base = (name: string) => path.join(root, name);

  it('ranks by distinct words, keeps profiles apart, skips own and binned chats and tool output', async () => {
    const dir = base('rank');
    chat(dir, 'two', [msg('two', work, '2026-01-01T00:00:00Z', 'the importer retry plan')]);
    chat(dir, 'one', [msg('one', work, '2026-03-01T00:00:00Z', 'importer only')]);
    chat(dir, 'mine', [msg('mine', work, '2026-03-02T00:00:00Z', 'importer retry')]);
    chat(dir, 'bin', [msg('bin', work, '2026-03-02T00:00:00Z', 'importer retry')]);
    chat(dir, 'priv', [msg('priv', personal, '2026-03-02T00:00:00Z', 'importer retry')]);
    chat(dir, 'tool', [
      line({
        type: 'user',
        sessionId: 'tool',
        cwd: work,
        message: { content: [{ type: 'tool_result', content: 'importer retry' }] },
      }),
    ]);
    const out = await searchChats('Importer retry x', work, 'mine', {
      dirs: () => [dir],
      binned: async () => ['bin'],
      titles: async () => new Map(),
    });
    expect(
      out
        .split('\n')
        .filter((l) => l.startsWith('- '))
        .map((l) => l.split(' | ')[3]),
    ).toEqual(['two', 'one']);
    const own = await searchChats('importer', personal, null, {
      dirs: () => [dir],
      binned: async () => [],
      titles: async () => new Map(),
    });
    expect(own).toContain('priv');
    expect(own).not.toContain('two');
  });

  it('ranks chats from other providers next to Claude chats, in the same profile only', async () => {
    const dir = base('mixed');
    chat(dir, 'c1', [msg('c1', work, '2026-05-01T00:00:00Z', 'quokka only')]);
    const others = async () => [
      {
        sessionId: 'thr',
        cwd: work,
        title: 'Codex chat',
        hits: [{ sessionId: 'thr', role: 'user' as const, text: 'quokka habitat', at: '2026-05-02T00:00:00Z' }],
      },
      {
        sessionId: 'far',
        cwd: personal,
        title: 'Other profile',
        hits: [{ sessionId: 'far', role: 'user' as const, text: 'quokka habitat', at: '2026-05-03T00:00:00Z' }],
      },
    ];
    const out = await searchChats('quokka habitat', work, null, {
      dirs: () => [dir],
      binned: async () => [],
      titles: async () => new Map(),
      others,
    });
    expect(out.split('\n').filter((l) => l.startsWith('- '))).toEqual([
      '- Codex chat | /srv/repo | 2026-05-02 | thr',
      '- quokka only | /srv/repo | 2026-05-01 | c1',
    ]);
  });
});
