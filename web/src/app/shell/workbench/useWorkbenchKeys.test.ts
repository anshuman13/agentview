import { afterAll, beforeEach, describe, expect, it, vi } from 'bun:test';
import { createRequire } from 'node:module';
import { stubGlobal, unstubAllGlobals } from '../../../../../testing';

// Later test files expect the real globals, not this file's stubs.
afterAll(unstubAllGlobals);

const noop = () => {
  // A stub: the code under test may call it, and the test has nothing to check there.
};

const require = createRequire(import.meta.url);
const react = require('react') as typeof import('react');
let view = { list: 'search', open: null, tag: null };
const openSearch = vi.fn();
// Bun keeps a module mock for every later test file, so the real modules go back after this one.
const realModules = {
  react: { ...(await import('react')) },
  '../../store': { ...(await import('../../store')) },
  '../../../chat/chatActions': { ...(await import('../../../chat/chatActions')) },
  '../../../chat/transcript/FindBar': { ...(await import('../../../chat/transcript/FindBar')) },
  '../../../hub/view': { ...(await import('../../../hub/view')) },
  '../../../ui/util': { ...(await import('../../../ui/util')) },
  './keys': { ...(await import('./keys')) },
};
afterAll(() => {
  for (const [name, mod] of Object.entries(realModules)) vi.mock(name, () => mod);
});
vi.mock('react', () => ({
  ...react,
  useEffect: (run: () => void) => {
    run();
  },
  useRef: (current: unknown) => ({ current }),
}));
vi.mock('../../store', () => ({ getState: () => ({ session: {} }), setUi: vi.fn() }));
vi.mock('../../../chat/chatActions', () => ({ sideChat: vi.fn() }));
vi.mock('../../../chat/transcript/FindBar', () => ({ requestFind: vi.fn() }));
vi.mock('../../../hub/view', () => ({ openSearch, useView: () => view }));
vi.mock('../../../ui/util', () => ({ command: vi.fn() }));
vi.mock('./keys', () => ({ MAC: true }));

let keys: ((e: object) => void)[] = [];
const input = { focus: vi.fn() };
stubGlobal('window', {
  addEventListener: (_: string, f: (e: object) => void) => keys.push(f),
  removeEventListener: noop,
  getSelection: () => ({ toString: () => 'picked' }),
});
stubGlobal('document', {
  body: {},
  activeElement: { closest: (s: string) => (s === '.assistant' ? {} : null) },
  querySelector: (s: string) =>
    s === '.brief .tr'
      ? { offsetParent: null }
      : s === '.as-editor .assistant'
        ? { offsetParent: {} }
        : s === '.assistant input[aria-label="Search"]'
          ? input
          : null,
});

const { useWorkbenchKeys } = await import('./useWorkbenchKeys');

const cmdF = () => {
  keys = [];
  useWorkbenchKeys({ toggleChat: vi.fn(), toggleSidebar: vi.fn(), toggleTerminal: vi.fn(), switchEditor: vi.fn() });
  keys[0]({ key: 'f', metaKey: true, altKey: false, shiftKey: false, preventDefault: vi.fn() });
};

describe('Cmd+F in Codex', () => {
  beforeEach(() => {
    openSearch.mockClear();
    input.focus.mockClear();
  });

  it('focuses the open Search page instead of opening it again', () => {
    view = { list: 'search', open: null, tag: null };
    cmdF();
    expect(input.focus).toHaveBeenCalled();
    expect(openSearch).not.toHaveBeenCalled();
  });

  it('opens Search with the selection from another list', () => {
    view = { list: 'meetings', open: null, tag: null };
    cmdF();
    expect(openSearch).toHaveBeenCalledWith('picked');
    expect(input.focus).not.toHaveBeenCalled();
  });
});
