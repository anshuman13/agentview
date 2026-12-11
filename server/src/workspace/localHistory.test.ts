import { expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { historyStore, MAX_ENTRIES, MAX_SNAPSHOT } from './localHistory.js';

it('keeps snapshots per repo and path, newest first, capped at 50 and 1 MB', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'lh-'));
  try {
    const h = historyStore(root);
    for (let i = 0; i < MAX_ENTRIES + 5; i++) await h.keep('/repo', 'a.ts', `v${i}`, 'save', 1000 + i);
    const a = await h.list('/repo', 'a.ts');
    expect(a).toHaveLength(MAX_ENTRIES);
    expect((await h.read('/repo', 'a.ts', a[0].id)).text).toBe(`v${MAX_ENTRIES + 4}`);
    expect((await h.read('/repo', 'a.ts', a[MAX_ENTRIES - 1].id)).text).toBe('v5');

    expect(await h.keep('/repo', 'a.ts', `v${MAX_ENTRIES + 4}`, 'agent')).toEqual({ kept: false });
    expect(await h.keep('/repo', 'a.ts', 'x'.repeat(MAX_SNAPSHOT + 1), 'save')).toEqual({ kept: false });

    await h.keep('/repo', 'b.ts', 'b', 'agent', 5);
    await h.keep('/other', 'a.ts', 'o', 'save', 5);
    expect(await h.list('/repo', 'b.ts')).toEqual([{ id: '5-agent', at: 5, kind: 'agent' }]);
    expect((await h.list('/other', 'a.ts')).map((e) => e.kind)).toEqual(['save']);

    await h.remove('/repo', 'b.ts', '5-agent');
    expect(await h.list('/repo', 'b.ts')).toEqual([]);
    expect(h.read('/repo', 'a.ts', '../x')).rejects.toThrow();
  } finally {
    rmSync(root, { recursive: true });
  }
});
