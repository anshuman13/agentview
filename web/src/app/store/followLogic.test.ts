import { describe, expect, it } from 'bun:test';
import { followsChange } from './followLogic';

describe('followsChange', () => {
  it('follows edit tools always and other writes only while the turn runs', () => {
    expect(followsChange('tool', 'src/a.ts', false)).toBe(true);
    expect(followsChange('watcher', 'render/all.tf', true)).toBe(true);
    expect(followsChange('watcher', 'render/all.tf', false)).toBe(false);
  });

  it('skips logs, databases, locks and temp files', () => {
    for (const p of ['server.log', 'data/app.sqlite', 'x.db-wal', 'bun.lock', 'a/.DS_Store', 'm.pyc']) expect(followsChange('tool', p, true)).toBe(false);
  });
});
