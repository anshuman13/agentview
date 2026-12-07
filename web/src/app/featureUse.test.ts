import { afterAll, beforeEach, describe, expect, it, vi } from 'bun:test';
import { FEATURES } from '../../../shared/workspace/featureUse';
import { stubGlobal, unstubAllGlobals } from '../../../testing';

// Later test files expect the real globals, not this file's stubs.
afterAll(unstubAllGlobals);

// Bun keeps a module mock for every later test file, so the real modules go back after this one.
const realModules = {
  './featureUseApi': { ...(await import('./featureUseApi')) },
  './store': { ...(await import('./store')) },
  './newChat': { ...(await import('./newChat')) },
  './runtime/notify': { ...(await import('./runtime/notify')) },
  '../chat/chatActions': { ...(await import('../chat/chatActions')) },
  '../hub/view': { ...(await import('../hub/view')) },
  '../ui/util': { ...(await import('../ui/util')) },
  '../hub/tasks/week/time': { ...(await import('../hub/tasks/week/time')) },
};
afterAll(() => {
  for (const [name, mod] of Object.entries(realModules)) vi.mock(name, () => mod);
});
vi.mock('./featureUseApi', () => ({ postFeatureUse: vi.fn(() => Promise.resolve({ recorded: true })) }));
vi.mock('./store', () => ({
  useStore: vi.fn(),
  api: vi.fn(),
  chatPath: vi.fn(),
  getState: () => ({ live: [], session: {}, ui: {} }),
  notice: vi.fn(),
  send: vi.fn(),
  setUi: vi.fn(),
  rootOf: (x: string) => x,
  setRoots: vi.fn(),
}));
vi.mock('./newChat', () => ({ newChat: vi.fn(), rememberModel: vi.fn() }));
vi.mock('./runtime/notify', () => ({ toggleNotify: vi.fn() }));
vi.mock('../chat/chatActions', () => ({ forkChat: vi.fn() }));
vi.mock('../hub/view', () => ({ openMeeting: vi.fn(), openMeetingAt: vi.fn(), openTask: vi.fn(), setView: vi.fn() }));
vi.mock('../ui/util', () => ({
  copyText: vi.fn(),
  reveal: vi.fn(),
  cx: vi.fn(),
  plural: vi.fn(),
  useReturnFocus: vi.fn(),
  listKeys: vi.fn(),
  Hl: vi.fn(),
  ago: vi.fn(),
  command: vi.fn(),
  slotRef: vi.fn(),
  useEscape: vi.fn(),
  readText: () => null,
  saveText: vi.fn(),
  stored: (_: string, fallback: unknown) => fallback,
}));
vi.mock('../hub/tasks/week/time', () => ({ clock: vi.fn() }));

const { appSettings } = await import('./appSettings');
const { PAGES } = await import('./pages');
const { track } = await import('./featureUse');
const { postFeatureUse } = await import('./featureUseApi');
const { perform } = await import('./palette/paletteActions');

const post = postFeatureUse as ReturnType<typeof vi.fn>;

describe('track', () => {
  beforeEach(() => {
    post.mockClear();
    stubGlobal('window', { dispatchEvent: vi.fn() });
    stubGlobal('CustomEvent', class {});
  });

  it('sends nothing while off', () => {
    appSettings.patch({ featureUse: false });
    track('page:mcp');
    perform('model:x');
    expect(post).not.toHaveBeenCalled();
  });

  it('sends one post per action while on, and only for catalogue ids', () => {
    appSettings.patch({ featureUse: true });
    track('page:nope');
    perform('model:x');
    perform('page:mcp');
    expect(post.mock.calls).toEqual([['palette:model']]);
  });

  it('the catalogue holds every page', () => {
    expect(PAGES.map((p) => `page:${p.id}`).filter((id) => !FEATURES.some((f) => f.id === id))).toEqual([]);
  });
});
