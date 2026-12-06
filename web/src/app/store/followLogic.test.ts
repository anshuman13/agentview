import { describe, expect, it } from 'bun:test';
import { followChange, nextChanged } from './followLogic';

const ui = { follow: true, openFile: null as string | null, followed: null as string | null, changed: [] as string[] };

describe('followChange', () => {
  it('opens the first edited file of a turn and lists the later ones', () => {
    const a = followChange(ui, 'tool', 'src/a.ts');
    expect(a.openFile).toBe('src/a.ts');
    const b = followChange(followChange(a, 'tool', 'src/b.ts'), 'tool', 'src/b.ts');
    expect(b.openFile).toBe('src/a.ts');
    expect(b.changed).toEqual(['src/b.ts']);
    expect(followChange(b, 'tool', 'src/a.ts')).toBe(b);
  });

  it('ignores folder writes, noise files and a paused follow', () => {
    expect(followChange(ui, 'watcher', 'web/e2e/shots/webkit/home-dark.png')).toBe(ui);
    for (const p of ['server.log', 'data/app.sqlite', 'bun.lock', 'a/.DS_Store'])
      expect(followChange(ui, 'tool', p)).toBe(ui);
    expect(followChange({ ...ui, follow: false }, 'tool', 'src/a.ts').openFile).toBeNull();
  });

  it('opens the waiting files one by one', () => {
    const s = nextChanged({ ...ui, openFile: 'a.ts', followed: 'a.ts', changed: ['b.ts', 'c.ts'] });
    expect(s.openFile).toBe('b.ts');
    expect(s.changed).toEqual(['c.ts']);
  });
});
