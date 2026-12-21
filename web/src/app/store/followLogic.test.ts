import { describe, expect, it } from 'bun:test';
import { followChange } from './followLogic';

const ui = { follow: true, openFile: null as string | null, followed: null as string | null, changed: [] as string[] };

describe('followChange', () => {
  it('ignores folder writes, noise files and a paused follow', () => {
    expect(followChange(ui, 'watcher', 'web/e2e/shots/webkit/home-dark.png')).toBe(ui);
    for (const p of ['server.log', 'data/app.sqlite', 'bun.lock', 'a/.DS_Store'])
      expect(followChange(ui, 'tool', p)).toBe(ui);
    expect(followChange({ ...ui, follow: false }, 'tool', 'src/a.ts').openFile).toBeNull();
  });
});
