import { afterAll, describe, expect, it, vi } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { stubGlobal, unstubAllGlobals } from '../../../testing';

// Later test files expect the real globals, not this file's stubs.
afterAll(unstubAllGlobals);

const noop = () => {
  // A stub: the code under test may call it, and the test has nothing to check there.
};

const store = {
  runs: [] as unknown[],
  live: [] as unknown[],
  pending: [] as unknown[],
  events: [] as unknown[],
  session: { id: 'c1', cwd: '/w' },
  recentFiles: [] as string[],
  ui: { sketch: null },
};
// Bun keeps a module mock for every later test file, so the real modules go back after this one.
const realModules = {
  '../hub/data': { ...(await import('../hub/data')) },
  './store': { ...(await import('./store')) },
  '../workspace/docs/useSketches': { ...(await import('../workspace/docs/useSketches')) },
};
afterAll(() => {
  for (const [name, mod] of Object.entries(realModules)) vi.mock(name, () => mod);
});
vi.mock('../hub/data', () => ({
  useAssistantStore: vi.fn(),
  assistantStore: vi.fn(),
  useAssistant: vi.fn(),
  useAssistantData: () => ({ jobs: [], runs: [] }),
  useAssistantTable: vi.fn(),
}));

const doc = {
  documentElement: { dataset: {}, style: {} },
  visibilityState: 'visible',
  addEventListener: noop,
  removeEventListener: noop,
};
stubGlobal('document', doc);
stubGlobal('window', {
  matchMedia: () => ({ matches: false }),
  addEventListener: noop,
  removeEventListener: noop,
});
stubGlobal('matchMedia', () => ({ matches: false }));
stubGlobal('localStorage', { getItem: () => null, setItem: noop, removeItem: noop });
stubGlobal('location', { search: '', hash: '' });

const realStore = await import('./store');
vi.mock('./store', () => ({ ...realStore, useStore: (select: (s: unknown) => unknown) => select(store) }));

const { RailHead } = await import('../sessions/brief/RailHead');
const { AboutGroup, PrivacyGroup } = await import('./shell/settings/Settings');
const realSketches = await import('../workspace/docs/useSketches');
vi.mock('../workspace/docs/useSketches', () => ({
  ...realSketches,
  useSketch: () => ({ html: "<h1>Login</h1><script>fetch('/api/state')</script>", problem: null, reload: noop }),
}));
const { SketchFrame, SketchList, Sketches, ThumbFrame } = await import('../workspace/docs/Sketches');

describe('page smoke', () => {
  it('the rail head of a job run waiting for review is its review card', () => {
    store.runs = [
      {
        id: 'r1',
        kind: 'job',
        sessionId: 's',
        chatId: 'c1',
        title: 'Fix the parser',
        what: '',
        startedAt: 1,
        endedAt: null,
        state: 'paused',
        why: '',
        round: 1,
        max: 1,
        nextAt: null,
        needsYou: true,
        branch: 'job/fix-parser',
        review: 'pending',
        rounds: [],
      },
    ];
    const html = renderToStaticMarkup(<RailHead />);
    expect(html).toContain('Commit, push and open a PR');
  });

  it('Sketches renders on an empty store', () => {
    expect(renderToStaticMarkup(<Sketches shown />)).toContain('skeleton-list');
  });

  it('Sketches folds to 5 cards with Show all', () => {
    const list = [1, 2, 3, 4, 5, 6].map((n) => ({
      name: `s${n}.html`,
      path: `.claude/sketches/s${n}.html`,
      mtime: Date.now(),
    }));
    const html = renderToStaticMarkup(<SketchList sketches={list} onOpen={noop} />);
    expect(html.match(/class="ui-pressable tile sk-card"/g)).toHaveLength(5);
    expect(html).toContain('class="sk-thumb"');
    expect(html).toContain('Show all 6');
  });

  it('the sketch frame has an empty sandbox and a srcdoc with the policy', () => {
    const html = renderToStaticMarkup(
      <SketchFrame
        name="login.html"
        html="<h1>Login</h1><script>fetch('/api/state')</script>"
        device="phone"
        theme="dark"
      />,
    );
    expect(html).toContain('<iframe sandbox=""');
    expect(html).not.toContain('allow-');
    expect(html).toContain('Content-Security-Policy');
    expect(html).toContain('data-theme=&quot;dark&quot;');
  });

  it('the sketch card preview has an empty sandbox with no allow-scripts', () => {
    const html = renderToStaticMarkup(
      <ThumbFrame
        file={{ name: 'login.html', path: '.claude/sketches/login.html', mtime: 1 }}
        theme="light"
        scale={0.2}
      />,
    );
    expect(html).toContain('<iframe sandbox=""');
    expect(html).not.toContain('allow-');
    expect(html).toContain('Content-Security-Policy');
  });

  it('Settings Privacy holds the analytics switch, About the Feature use row while it has counts', () => {
    const privacy = (on: boolean) =>
      renderToStaticMarkup(<PrivacyGroup on={on} onToggle={noop} onInfo={noop} onBack={noop} />);
    expect(privacy(false)).toContain('Feature analytics');
    expect(privacy(false)).not.toContain('checked=""');
    expect(privacy(true)).toContain('checked=""');
    const about = (featureUse: boolean) =>
      renderToStaticMarkup(<AboutGroup featureUse={featureUse} onFeatureUse={noop} onBack={noop} />);
    expect(about(false)).not.toContain('Feature use');
    expect(about(true)).toContain('Feature use');
  });
});
