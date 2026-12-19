import { afterAll, describe, expect, it } from 'bun:test';
import { getState } from './store';
import { buildRows } from '../chat/transcript/build/buildCardLogic';
import { openSpec, specPath } from './openSpec';

// setUi updates the window title.
const g = globalThis as Record<string, unknown>;
g.document ??= { title: '' };
afterAll(() => delete g.document);

describe('Open spec', () => {
  it('opens the build bar row spec by its full path', () => {
    const [row] = buildRows([
      { sessionId: 's1', title: 'x', state: 'running', done: 1, total: 3, spec: '/w/app/.agentview/specs/x.md' },
    ]);
    openSpec(row?.spec ?? '');
    expect(getState().ui.openFile).toBe('/w/app/.agentview/specs/x.md');
    expect(getState().ui.follow).toBe(false);
  });

  it('joins a run spec to its folder', () => {
    expect(specPath('.agentview/specs/x.md', '/w/app/')).toBe('/w/app/.agentview/specs/x.md');
    expect(specPath('/w/app/x.md', '/other')).toBe('/w/app/x.md');
  });
});
