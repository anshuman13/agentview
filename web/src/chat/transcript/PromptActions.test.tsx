import { afterAll, describe, expect, it, vi } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRequire } from 'node:module';

const react = createRequire(import.meta.url)('react') as typeof import('react');
const { useSyncExternalStore } = react;
// Bun keeps a module mock for every later test file, so the real modules go back after this one.
const realModules = {
  react: { ...(await import('react')) },
};
afterAll(() => {
  for (const [name, mod] of Object.entries(realModules)) vi.mock(name, () => mod);
});
vi.mock('react', () => ({
  ...react,
  useSyncExternalStore: (subscribe: never, get: () => unknown) => useSyncExternalStore(subscribe, get, get),
}));

const { Row } = await import('./Transcript');

const html = (extra: object) =>
  renderToStaticMarkup(<Row it={{ kind: 'user', id: 'u1', text: 'hi', at: 1, ...extra }} cwd="/w/app" />);

describe('sent prompt actions', () => {
  it('show Use again on a sent prompt, only Send now on a queued one', () => {
    const sent = html({});
    expect(sent).toContain('Use again');
    expect(sent).not.toContain('Copy');
    expect(sent).not.toContain('Send now');
    const queued = html({ queued: true });
    expect(queued).toContain('Send now');
    expect(queued).not.toContain('Use again');
  });

  it('show a mic glyph only for a spoken prompt', () => {
    expect(html({ voice: true })).toContain('codicon-mic');
    expect(html({})).not.toContain('codicon-mic');
  });
});
