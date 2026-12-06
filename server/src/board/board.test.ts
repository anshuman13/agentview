import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'bun:test';
import type { CardTokens } from '../../../shared/board/board.js';
import { boardInfo, listSpecs, sessionsOf, specFile, type BoardDeps } from './board.js';

const t = (n: number): CardTokens => ({ input: n, output: n * 2, cacheWrite: n * 3, cacheRead: n * 4 });

// Chat a ran on as a2 after /clear and started build b (which went on as b2); chat c started nothing.
const deps: BoardDeps = {
  groupOf: async (id) => ({ a: ['a', 'a2'], a2: ['a', 'a2'], b: ['b', 'b2'] })[id] ?? [id],
  spawnedOf: async (id) => ({ a2: ['b'] })[id] ?? [],
  tokensByChat: (ids) => new Map(ids.filter((id) => id !== 'idle').map((id) => [id, t(id.length)])),
};

const repo = mkdtempSync(path.join(os.tmpdir(), 'board-repo-'));
afterAll(() => rmSync(repo, { recursive: true, force: true }));

describe('board tokens', () => {
  it('counts a chat, its later sessions and the builds it started with theirs', async () => {
    expect(await sessionsOf('a', deps)).toEqual(['a', 'a2', 'b', 'b2']);
    expect(await sessionsOf('c', deps)).toEqual(['c']);
  });

  it('sums each card once per session, even when two linked chats share one', async () => {
    const info = await boardInfo(
      [
        { id: 'k1', chats: ['a', 'a2'] },
        { id: 'k2', chats: ['c', 'idle'] },
        { id: 'k3', chats: [] },
      ],
      deps,
    );
    // a, b: 1 each; a2, b2: 2 each.
    expect(info.k1.tokens).toEqual(t(6));
    expect(info.k2.tokens).toEqual(t(1));
    expect(info.k3).toEqual({ tokens: t(0) });
  });
});

describe('board specs', () => {
  mkdirSync(path.join(repo, '.agentview', 'specs'), { recursive: true });
  mkdirSync(path.join(repo, '.claude', 'specs'), { recursive: true });
  writeFileSync(
    path.join(repo, '.agentview', 'specs', 'one.md'),
    '# One\n\n- [x] a\n- [ ] b\n  - [X] c\n```\n- [ ] not a task\n```\n',
  );
  writeFileSync(path.join(repo, '.claude', 'specs', 'old.md'), '- [ ] x\n');
  writeFileSync(path.join(repo, '.agentview', 'specs', 'notes.txt'), '');
  utimesSync(path.join(repo, '.claude', 'specs', 'old.md'), 1, 1);

  it('reads ticked and total task boxes, and says when the spec is gone', async () => {
    const info = await boardInfo(
      [
        { id: 'k1', chats: [], repo, spec: '.agentview/specs/one.md' },
        { id: 'k2', chats: [], repo, spec: '.agentview/specs/gone.md' },
        { id: 'k3', chats: [], repo: null, spec: '.agentview/specs/one.md' },
      ],
      deps,
    );
    expect(info.k1.spec).toEqual({ done: 2, total: 3 });
    expect(info.k2.spec).toEqual({ missing: true });
    expect(info.k3.spec).toBeUndefined();
  });

  it('never reads a file outside the repo or one that is not a spec', () => {
    expect(specFile(repo, '.agentview/specs/one.md')).toBe(path.join(repo, '.agentview/specs/one.md'));
    expect(specFile(repo, '../other/.agentview/specs/x.md')).toBeNull();
    expect(specFile(repo, 'src/index.ts')).toBeNull();
    expect(specFile('relative', '.agentview/specs/one.md')).toBeNull();
  });

  it('lists the specs of a repo, newest first', async () => {
    expect(await listSpecs(repo)).toEqual(['.agentview/specs/one.md', '.claude/specs/old.md']);
    expect(await listSpecs(path.join(repo, 'missing'))).toEqual([]);
  });
});
