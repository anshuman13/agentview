import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { stubEnv, unstubAllEnvs } from '../../../../testing.js';

let home: string;
let spawned: typeof import('./spawned.js');

beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'spawned-'));
  stubEnv('HOME', home);
  spawned = await import('./spawned.js');
});

afterAll(() => {
  unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
});

describe('spawn links', () => {
  it('records each child once, never a self link, and lists children oldest first', async () => {
    expect(await spawned.listSpawned()).toEqual({});
    await spawned.linkSpawned('c', 'p', 2);
    await spawned.linkSpawned('b', 'p', 1);
    await spawned.linkSpawned('b', 'q', 3);
    await spawned.linkSpawned('s', 's', 4);
    expect(await spawned.listSpawned()).toEqual({
      b: { parent: 'p', kind: 'build', at: 1 },
      c: { parent: 'p', kind: 'build', at: 2 },
    });
    expect(await spawned.spawnedOf('p')).toEqual(['b', 'c']);
    expect(await spawned.spawnedOf('q')).toEqual([]);
    expect(JSON.parse(fs.readFileSync(path.join(home, '.agentview', 'spawned.json'), 'utf8')).b.parent).toBe('p');
  });
});

describe('side chats', () => {
  it('stay out of the builds and belong to the chat they were copied from', async () => {
    await spawned.linkSide('side', 'c', 5);
    await spawned.linkSide('side', 'q', 6);
    expect(await spawned.listSides()).toEqual({ side: { parent: 'c', kind: 'side', at: 5 } });
    expect(await spawned.listSpawned()).not.toHaveProperty('side');
    expect(await spawned.spawnedOf('c')).toEqual([]);
    await spawned.linkSpawned('of-side', 'side', 7);
    expect((await spawned.listSpawned())['of-side'].parent).toBe('side');
  });
});

describe('build continuations', () => {
  const chain = [
    { sessionId: 'b', lastModified: 10 },
    { sessionId: 't1', via: 'build' as const, lastModified: 20 },
    { sessionId: 't2', via: 'build' as const, lastModified: 30 },
  ];

  it('keeps task sessions folded while the build runs or right after it ends', () => {
    expect(spawned.continuations(chain, null)).toEqual([]);
    expect(spawned.continuations(chain, 25)).toEqual([]);
  });

  it('lists the last task session typed in after the end and each /clear sub-chat', () => {
    const later = [...chain, { sessionId: 'c1', via: 'clear' as const, lastModified: 200_000 }];
    expect(spawned.continuations(later, -100_000)).toEqual([
      { sessionId: 't2', resumed: true },
      { sessionId: 'c1', resumed: false },
    ]);
  });
});
