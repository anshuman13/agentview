import { afterAll, describe, expect, test, vi } from 'bun:test';
import { profileOf } from '../../settings.js';

const hub = { rows: vi.fn(), push: vi.fn() };
// Bun keeps a module mock for every later test file, so the real module goes back after this one. A module first
// imported by a later file can still get this mock, so it also hands every call to the real module once this file ends.
const realModule = { ...(await import('../../integrations/assistant.js')) };
let mocked = true;
afterAll(() => {
  mocked = false;
  vi.mock('../../integrations/assistant.js', () => realModule);
});
vi.mock('../../integrations/assistant.js', () => ({
  ...realModule,
  hubRows: (...a: Parameters<typeof realModule.hubRows>) => (mocked ? hub.rows(...a) : realModule.hubRows(...a)),
  hubPush: (...a: Parameters<typeof realModule.hubPush>) => (mocked ? hub.push(...a) : realModule.hubPush(...a)),
}));
const { checkFields, dataWriteTool, trackedAs } = await import('./data.js');

describe('checkFields', () => {
  test('turns date strings into epoch ms and replans a rescheduled job', () => {
    const f: Record<string, string | number | null> = { schedule: '*/15 0-8 * * *', at: '2026-11-02T00:00:00Z' };
    expect(checkFields('jobs', f)).toBeNull();
    expect(f).toEqual({ schedule: '*/15 0-8 * * *', at: Date.UTC(2026, 10, 2), next_run_at: null });
  });
  test('rejects a schedule that never runs', () => {
    expect(checkFields('jobs', { schedule: '16 20 1 11' })).toMatch(/never runs/);
    expect(checkFields('jobs', { schedule: 'once 2026-11-01 20:16' }, Date.UTC(2026, 10, 2))).toMatch(/never runs/);
  });
});

describe('trackedAs', () => {
  test('matches a text-only task by its shown title and skips a row with no title or text', () => {
    const textOnly = { id: 'a', status: 'open', title: null, text: 'Send the deck\nto Ada' };
    const blank = { id: 'b', status: 'open', title: null, text: null };
    expect(trackedAs([textOnly], { title: 'Send the deck' })).toBe(textOnly);
    expect(trackedAs([blank], { title: 'Untitled' })).toBeUndefined();
  });
});

describe('data_write', () => {
  test('rejects a job repo, which only the job page sets', async () => {
    const out = await dataWriteTool.handler({ table: 'jobs', fields: { repo: '/tmp/x' } }, { cwd: '/tmp' } as never);
    expect(out).toMatch(/Unknown fields for jobs: repo/);
  });
  test('refuses to change a job that has a repo, and still changes one without', async () => {
    const cwd = '/tmp';
    hub.rows.mockResolvedValue([
      { id: 'a', profile: profileOf(cwd), repo: '/r' },
      { id: 'b', profile: profileOf(cwd), repo: null },
    ]);
    expect(await dataWriteTool.handler({ table: 'jobs', id: 'a', fields: { prompt: 'x' } }, { cwd } as never)).toBe(
      'A job with a repo is changed on the job page only.',
    );
    expect(await dataWriteTool.handler({ table: 'jobs', id: 'b', fields: { prompt: 'x' } }, { cwd } as never)).toMatch(
      /Updated jobs/,
    );
  });
  test('tags an item a chat creates with that chat, keeps a passed source and leaves updates alone', async () => {
    const cwd = '/tmp';
    const pushed = () => hub.push.mock.calls.at(-1)![0][0].fields;
    await dataWriteTool.handler({ table: 'items', fields: { title: 'a' } }, { cwd, chatId: 's1' } as never);
    expect(pushed()).toMatchObject({ source: 'chat', source_url: '/?session=s1' });
    await dataWriteTool.handler({ table: 'items', fields: { title: 'b', source: 'slack' } }, {
      cwd,
      chatId: 's1',
    } as never);
    expect(pushed()).toEqual({ title: 'b', source: 'slack' });
    await dataWriteTool.handler({ table: 'items', fields: { title: 'e', source_url: 'https://x.test' } }, {
      cwd,
      chatId: 's1',
    } as never);
    expect(pushed()).toEqual({ title: 'e', source_url: 'https://x.test' });
    await dataWriteTool.handler({ table: 'items', fields: { title: 'c' } }, { cwd, chatId: null } as never);
    expect(pushed()).toEqual({ title: 'c' });
    hub.rows.mockResolvedValue([{ id: 'x', profile: profileOf(cwd) }]);
    await dataWriteTool.handler({ table: 'items', id: 'x', fields: { title: 'd' } }, { cwd, chatId: 's1' } as never);
    expect(pushed()).toEqual({ title: 'd' });
  });
  test('answers with a matching open or recently dismissed task instead of adding it again', async () => {
    const cwd = '/tmp';
    const now = Date.now();
    const p = profileOf(cwd);
    hub.rows.mockResolvedValue([
      { id: 'o', profile: p, status: 'open', title: 'Review the quarterly budget draft', updated_at: now },
      {
        id: 'd',
        profile: p,
        status: 'dismissed',
        title: 'Book flights to Bergen conference',
        updated_at: now - 86_400_000,
      },
      {
        id: 'x',
        profile: p,
        status: 'done',
        title: 'Renew passport application form',
        updated_at: now - 40 * 86_400_000,
      },
      {
        id: 'u',
        profile: p,
        status: 'unassigned',
        title: 'Create the Slack channel for prompts',
        updated_at: now - 40 * 86_400_000,
      },
      { id: 't', profile: p, status: 'open', title: null, text: 'Send the deck\nto Ada', updated_at: now },
    ]);
    hub.push.mockClear();
    const write = (fields: Record<string, string>) =>
      dataWriteTool.handler({ table: 'items', fields }, { cwd } as never);
    expect(await write({ title: 'review quarterly budget draft' })).toBe(
      'Already tracked: Review the quarterly budget draft [o] (open)',
    );
    expect(await write({ title: 'Book flights for the Bergen conference', status: 'suggested' })).toBe(
      'Already tracked: Book flights to Bergen conference [d] (dismissed)',
    );
    expect(await write({ title: 'Create Slack channel for prompts' })).toBe(
      'Already tracked: Create the Slack channel for prompts [u] (unassigned)',
    );
    expect(await write({ title: 'Send the deck' })).toBe('Already tracked: Send the deck [t] (open)');
    expect(hub.push).not.toHaveBeenCalled();
    expect(await write({ title: 'Renew passport application form' })).toMatch(/^Created items/);
    expect(await write({ title: 'Review the quarterly budget draft', status: 'note' })).toMatch(/^Created items/);
    expect(hub.push).toHaveBeenCalledTimes(2);
  });
  test('refuses job writes from an unattended chat', async () => {
    expect(
      await dataWriteTool.handler({ table: 'jobs', fields: { prompt: 'x', tools: 'browser' } }, {
        cwd: '/tmp',
        unattended: true,
      } as never),
    ).toBe('An unattended chat cannot create or change jobs.');
  });
});
