import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'bun:test';
import { createRequire } from 'node:module';
import { stubGlobal, unstubAllGlobals } from '../../../testing';

const require = createRequire(import.meta.url);
const react = require('react') as typeof import('react');

// A minimal hook runtime: slots kept across renders, effects run after a render when their deps change.
let slots: unknown[] = [];
let at = 0;
let effects: (() => void)[] = [];
const same = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
function slot<T>(init: () => T): [T, (v: T) => void, number] {
  const i = at++;
  if (!(i in slots)) slots[i] = init();
  return [
    slots[i] as T,
    (v) => {
      slots[i] = v;
    },
    i,
  ];
}
// Bun keeps a module mock for every later test file, so the real modules go back after this one.
const realModules = {
  react: { ...(await import('react')) },
};
afterAll(() => {
  for (const [name, mod] of Object.entries(realModules)) vi.mock(name, () => mod);
});
vi.mock('react', () => ({
  ...react,
  useState: (v: unknown) => {
    const [s, set] = slot(() => v);
    return [s, set];
  },
  useRef: (current: unknown) => slot(() => ({ current }))[0],
  useCallback: (f: unknown, deps: unknown[]) => {
    const [s, set] = slot(() => ({ f, deps }));
    if (!same(s.deps, deps)) set({ f, deps });
    return (slots[at - 1] as { f: unknown }).f;
  },
  useEffect: (run: () => (() => void) | void, deps: unknown[]) => {
    const [s, set] = slot<{ deps: unknown[] | null; stop?: (() => void) | void }>(() => ({ deps: null }));
    if (s.deps && same(s.deps, deps)) return;
    effects.push(() => {
      s.stop?.();
      set({ deps, stop: run() });
    });
  },
}));

const { useLoad } = await import('./useLoad');

function render<T>(load: (() => Promise<T>) | null, poll: (d: T) => boolean) {
  at = 0;
  effects = [];
  const out = useLoad(load, poll);
  effects.forEach((e) => e());
  return out;
}

const timers = new Map<number, () => void>();
let nextTimer = 0;

describe('useLoad', () => {
  beforeEach(() => {
    slots = [];
    timers.clear();
    stubGlobal('setInterval', (f: () => void) => {
      timers.set(++nextTimer, f);
      return nextTimer;
    });
    stubGlobal('clearInterval', (t: number) => {
      timers.delete(t);
    });
  });
  afterEach(() => unstubAllGlobals());

  it('loads and shows the data', async () => {
    const load = () => Promise.resolve(1);
    await render(load, () => false).reload();
    expect(render(load, () => false)).toMatchObject({ data: 1, error: null });
  });

  it('sends nothing without a loader', () => {
    expect(render(null, () => true)).toMatchObject({ data: null, error: null });
    expect(timers.size).toBe(0);
  });

  it('shows the error and clears the data', async () => {
    let fail = false;
    const load = () => (fail ? Promise.reject(new Error('down')) : Promise.resolve(1));
    await render(load, () => false).reload();
    fail = true;
    await render(load, () => false).reload();
    expect(render(load, () => false)).toMatchObject({ data: null, error: 'down' });
  });

  it('drops a reply that a newer load overtook', async () => {
    const replies: ((v: string) => void)[] = [];
    const load = () =>
      new Promise<string>((r) => {
        replies.push(r);
      });
    const first = render(load, () => false);
    const second = first.reload();
    replies[1]('new');
    replies[0]('old');
    await second;
    await Promise.resolve();
    expect(render(load, () => false).data).toBe('new');
  });

  it('polls while poll says so and stops after', async () => {
    let n = 0;
    const load = vi.fn(() => Promise.resolve(++n));
    const poll = (d: number) => d < 2;
    render(load, poll);
    await Promise.resolve();
    expect(render(load, poll).data).toBe(1);
    expect(timers.size).toBe(1);
    [...timers.values()][0]();
    await Promise.resolve();
    expect(render(load, poll).data).toBe(2);
    expect(timers.size).toBe(0);
    expect(load).toHaveBeenCalledTimes(2);
  });
});
