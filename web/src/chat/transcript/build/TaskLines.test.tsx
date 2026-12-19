import { afterAll, describe, expect, it, vi } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRequire } from 'node:module';
import { stubGlobal, unstubAllGlobals } from '../../../../../testing';

// Later test files expect the real globals, not this file's stubs.
afterAll(unstubAllGlobals);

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

const { Tasks, claimItems } = await import('./TaskLines');
const { setShownWork, toggleWork } = await import('../../chatActions');

const row = (id: string) =>
  ({
    kind: 'fold',
    id,
    hidden: [],
    work: {
      tools: 3,
      files: 0,
      agents: 0,
      failed: 0,
      ms: 0,
      cost: 0,
      add: 0,
      del: 0,
    },
    last: true,
    steps: [],
    now: '',
    thought: '',
    claims: [],
    proposed: [],
    remembered: [],
  }) as never;
const html = (id: string) => renderToStaticMarkup(<Tasks row={row(id)} live={false} />);

describe('tools button', () => {
  it('opens a turn, closes it on a second press and switches to another turn', () => {
    const sent: string[] = [];
    stubGlobal('window', {
      dispatchEvent: (e: CustomEvent) => sent.push(`${e.type} ${e.detail}`),
    });
    stubGlobal(
      'CustomEvent',
      class {
        constructor(
          public type: string,
          init: { detail: string },
        ) {
          Object.assign(this, init);
        }
      },
    );
    expect(html('t1')).toContain('aria-pressed="false"');
    toggleWork('t1');
    setShownWork('rail', 't1');
    expect(html('t1')).toContain('aria-pressed="true"');
    expect(html('t2')).toContain('aria-pressed="false"');
    toggleWork('t1');
    toggleWork('t2');
    expect(sent).toEqual(['open-work t1', 'close-work t1', 'open-work t2']);
    setShownWork('rail', null);
  });
});

describe('turn row menu', () => {
  it('lists the claim and memory lists whose counts are above zero', () => {
    expect(claimItems({ claims: [], proposed: [], remembered: [] })).toEqual([]);
    expect(claimItems({ claims: [1, 2], proposed: [], remembered: ['a.md'] }).map((i) => i.label)).toEqual([
      'Used 2 claims',
      'Remembered 1 memory',
    ]);
    expect(claimItems({ claims: [], proposed: [1], remembered: [] }).map((i) => i.list)).toEqual(['proposed']);
  });

  it('leaves Remembered out of a read-only chat, which has no composer to open the Memory sheet', () => {
    expect(
      claimItems({
        claims: [1],
        proposed: [],
        remembered: ['a.md'],
        readOnly: true,
      }).map((i) => i.list),
    ).toEqual(['used']);
    expect(
      claimItems({
        claims: [],
        proposed: [],
        remembered: ['a.md'],
        readOnly: true,
      }),
    ).toEqual([]);
  });
});

describe('running task text', () => {
  it('renders a long thought whole, with no cut in its CSS', async () => {
    const long = `Reading the spec and the notes, then ${'checking every row of the build bar '.repeat(8)}before the commit`;
    const out = renderToStaticMarkup(<Tasks row={{ ...(row('t3') as object), thought: long } as never} live />);
    expect(out).toContain(long);
    const css = await Bun.file(new URL('../../../styles/features/transcript.css', import.meta.url)).text();
    const rule = css.slice(css.indexOf('\n.tr-thought {'), css.indexOf('}', css.indexOf('\n.tr-thought {')));
    expect(rule).not.toMatch(/ellipsis|nowrap|line-clamp/);
  });
});
