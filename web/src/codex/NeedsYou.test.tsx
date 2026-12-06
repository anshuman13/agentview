import { beforeEach, describe, expect, it, vi } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRequire } from 'node:module';
import type { ItemRow } from './data/sync';
import * as data from './data';
import * as ui from '../ui';
import { dismissedKeys } from '../../../shared/chat/dismissed';

const empty = { meetings: [], chats: [] as unknown[], briefs: [], items: [], jobs: [], runs: [] };
const mocks = { store: {} as Record<string, ReturnType<typeof vi.fn>>, snack: vi.fn(), data: empty };

const react = createRequire(import.meta.url)('react') as typeof import('react');
vi.mock('react', () => {
  const real = react;
  const { useSyncExternalStore } = real;
  return {
    ...real,
    useSyncExternalStore: (subscribe: never, get: () => unknown) => useSyncExternalStore(subscribe, get, get),
  };
});
vi.mock('./data', () => ({
  ...data,
  useAssistantStore: () => mocks.store,
  useAssistantData: () => mocks.data,
  useCodex: () => ({ facts: [] }),
}));
vi.mock('./useActions', () => ({ useActions: () => ({}) }));
vi.mock('../ui', () => ({
  ...ui,
  toast: (text: string, o?: { undo?: () => void }) => (o ? mocks.snack(text, o.undo) : mocks.snack(text)),
}));
vi.mock('../ui/ListRow', () => ({
  ListRow: ({ label, menu }: { label: string; menu?: React.ReactNode }) => (
    <div>
      {label}
      {menu}
    </div>
  ),
  RowList: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('./meetings/ActionRow', () => ({
  ActionRow: ({
    row,
    extraItems,
  }: {
    row: ItemRow;
    extraItems?: (c: (f: () => void) => () => void) => React.ReactNode;
  }) => (
    <div>
      {row.title}
      {extraItems?.((f) => f)}
    </div>
  ),
}));

const { NeedsYou, useNeedsYou } = await import('./NeedsYou');

const dm = { profile: 'work', id: 'c', name: 'Ada', last_at: 1, summary: 'FYI', url: null };
const split: Record<string, unknown[]> = { overdue: [], today: [], later: [], review: [], asks: [], meetingsToday: [] };

const rendered = (s = split) => {
  let n!: ReturnType<typeof useNeedsYou>;
  const Probe = () => {
    n = useNeedsYou(s as never, 0);
    return null;
  };
  renderToStaticMarkup(<Probe />);
  return n;
};
const show = (rows: unknown[]) => renderToStaticMarkup(<NeedsYou n={{ rows } as never} now={0} onShowOld={() => {}} />);

beforeEach(() => {
  mocks.snack.mockClear();
  mocks.data = empty;
  mocks.store.capture = vi.fn();
  mocks.store.update = vi.fn(() => Promise.resolve());
  mocks.store.editRow = vi.fn(() => Promise.resolve());
  mocks.store.snapshot = vi.fn(() => ({ briefs: [] }));
});

describe('NeedsYou triage', () => {
  it('leaves overdue, at-risk and suggested tasks out, and keeps a waiting DM', () => {
    const task = (id: string, extra: object) =>
      ({ id, profile: 'work', title: id, status: 'open', ...extra }) as unknown as ItemRow;
    const overdue = task('late', { at: '2020-01-01T09:00' });
    const soon = task('soon', { at: new Date(60_000).toISOString() });
    const promise = task('said:gmail:1', { status: 'suggested', source: 'gmail' });
    const s = { ...split, overdue: [overdue], today: [soon], review: [promise] };
    expect(rendered(s).rows).toEqual([]);
    mocks.data = { ...mocks.data, chats: [{ ...dm, kind: 'dm', waiting: 1 }] };
    expect(rendered(s).rows.map((r) => r.kind)).toEqual(['dm']);
  });

  it('puts Nothing asked before Dismiss in the DM and Slack menus', () => {
    const rows = [
      { kind: 'dm', chat: dm, keys: [] },
      { kind: 'slack', x: { title: 'Reply to Bo', why: '', url: null }, profile: 'work', keys: ['s'] },
    ];
    const html = show(rows);
    expect(html.match(/Nothing asked/g)).toHaveLength(2);
    expect(html).toMatch(/Nothing asked.*Dismiss.*Nothing asked.*Dismiss/s);
  });

  it('titles a failed job row with the job name', () => {
    const job = { id: 'j', profile: 'work', name: 'Daily digest' };
    const run = { id: 'r', status: 'error', output: 'Timed out\nstack', finished_at: 1 };
    expect(show([{ kind: 'failedJob', job, run, canRun: true, keys: ['job:work:j'] }])).toContain(
      'Daily digest failed',
    );
  });

  it('reads Make task in the DM and Slack menus and Undo deletes the new task and brings the row back', async () => {
    const html = show([
      { kind: 'dm', chat: dm, keys: [] },
      {
        kind: 'slack',
        x: { title: 'Reply to Bo', why: '', url: null },
        brief: { profile: 'work', id: 'b' },
        keys: ['s'],
      },
    ]);
    expect(html.match(/Make task/g)).toHaveLength(2);
    expect(html).not.toContain('Make a task');
    const made = { id: 't', profile: 'work' } as unknown as ItemRow;
    mocks.store.capture = vi.fn(() => Promise.resolve(made));
    rendered().chatTask(dm as never);
    await new Promise((r) => setTimeout(r));
    expect(mocks.store.editRow).toHaveBeenLastCalledWith('chats', dm, { waiting: 0 });
    expect(mocks.snack.mock.calls[0][0]).toBe('Added to Tasks');
    mocks.snack.mock.calls[0][1]();
    expect(mocks.store.update).toHaveBeenLastCalledWith(made, { deleted: 1 });
    expect(mocks.store.editRow).toHaveBeenLastCalledWith('chats', dm, { waiting: 1 });
  });

  it('keeps the row and shows the error when the note write fails', async () => {
    mocks.store.capture = vi.fn(() => Promise.reject(new Error('offline')));
    rendered().chatNote(dm as never);
    await new Promise((r) => setTimeout(r));
    expect(mocks.snack).toHaveBeenCalledTimes(1);
    expect(mocks.snack).toHaveBeenCalledWith('Could not save the note. The item is still here.');
  });

  it('dismisses on the hub rows, so other devices hide them too, and Undo restores them', () => {
    const n = rendered();
    n.dismissChat(dm as never);
    expect(mocks.store.editRow).toHaveBeenLastCalledWith('chats', dm, { waiting: 0 });
    mocks.snack.mock.calls[0][1]();
    expect(mocks.store.editRow).toHaveBeenLastCalledWith('chats', dm, { waiting: 1 });
    const brief = { profile: 'work', id: 'b', dismissed: 'https://x/1' };
    n.dismissBullet(brief as never, { title: 'Reply to Bo', why: '', url: 'https://x/2' });
    const dismissed = () => dismissedKeys(mocks.store.editRow.mock.calls.at(-1)![2].dismissed);
    expect(dismissed()).toEqual(['https://x/1', 'https://x/2']);
    mocks.snack.mock.calls[1][1]();
    expect(dismissed()).toEqual(['https://x/1']);
  });
});
