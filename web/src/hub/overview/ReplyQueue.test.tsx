import { describe, expect, it, vi } from 'bun:test';
import type { ItemRow } from '../data/sync';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  ReplyQueue,
  adminList,
  askKey,
  askMenu,
  askPrimary,
  askStatus,
  queued,
  replyQueue,
  snoozeOptions,
  staleAsks,
} from './ReplyQueue';

vi.mock('../tasks/data/engine', () => ({ reviewedSince: (r: { at?: number }) => r.at ?? 0, errorText: String }));
vi.mock('../data', () => ({ useAssistantStore: () => ({}) }));
vi.mock('../useActions', () => ({ useActions: () => ({}) }));

const row = (id: string, tags: string, extra: Partial<ItemRow> = {}) =>
  ({
    id,
    profile: 'work',
    title: `Ask ${id}`,
    people: 'Ada',
    source: 'slack',
    status: 'suggested',
    tags,
    draft: 'Hello\nthere',
    source_url: 'https://x.test/t',
    ...extra,
  }) as ItemRow;

describe('adminList', () => {
  it('copies the shown title of access and limit asks', () => {
    const rows = [
      row('a', 'access', { title: null, text: 'Add Kim to Linear\nplease', people: 'Kim', source_url: null }),
      row('b', 'access', { title: '  ', text: null, people: '', source_url: null }),
      row('c', 'limit', { title: "Raise Ana's limit", people: 'Ana' }),
      row('d', 'faq'),
    ];
    expect(adminList(rows)).toBe(
      "- Kim: Add Kim to Linear\n- Slack: Untitled\n- Ana: Raise Ana's limit https://x.test/t",
    );
  });
});

describe('staleAsks', () => {
  const now = 10 * 86400_000;
  const at = (id: string, days: number) => row(id, '', { at: now - days * 86400_000 } as Partial<ItemRow>);

  it('keeps asks older than 3 days in order and counts exactly 3 as fresh', () => {
    const rows = [at('a', 4), at('b', 3), at('c', 1), at('d', 9)];
    expect(staleAsks(rows, now).map((r) => r.id)).toEqual(['a', 'd']);
  });

  it('leaves out a task rolled three times, which stays in Tasks review', () => {
    const rolled = row('r', '', { at: now - 9 * 86400_000, rolls: 3 } as Partial<ItemRow>);
    expect(staleAsks(replyQueue([rolled, at('a', 4)], now), now).map((r) => r.id)).toEqual(['a']);
    expect(queued(rolled)).toBe(false);
  });
});

describe('snooze', () => {
  const now = new Date(2026, 10, 6, 10).getTime();
  it('leaves out asks snoozed into the future and keeps past, null and missing ones', () => {
    const ids = replyQueue(
      [
        row('a', '', { snoozed_until: now + 1 }),
        row('b', '', { snoozed_until: now - 1 }),
        row('c', '', { snoozed_until: null }),
        row('d', ''),
      ],
      now,
    ).map((r) => r.id);
    expect(ids.sort()).toEqual(['b', 'c', 'd']);
  });

  it('offers Monday 09:00 from a Friday work ask and the next day for personal, and drops Later today from 15:00', () => {
    const fri = new Date(2026, 10, 6, 10).getTime();
    expect(new Date(snoozeOptions(fri, 'work').at(-1)!.at).getDay()).toBe(1);
    expect(new Date(snoozeOptions(fri, 'personal').at(-1)!.at).getDay()).toBe(6);
    expect(snoozeOptions(fri, 'work').map((o) => o.label)).toContain('Later today, 16:00');
    expect(snoozeOptions(new Date(2026, 10, 6, 15).getTime(), 'work').map((o) => o.label)).not.toContain(
      'Later today, 16:00',
    );
  });
});

describe('askKey', () => {
  const key = (k: string, extra = {}) =>
    ({
      key: k,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      preventDefault: vi.fn(),
      ...extra,
    }) as unknown as React.KeyboardEvent<HTMLElement>;
  const setup = (a: Partial<{ has: boolean; busy: boolean }> = {}) => {
    const send = vi.fn(async () => {});
    const skip = vi.fn(async () => {});
    return { send, skip, a: { has: true, busy: false, send, skip, ...a } };
  };

  it('s sends a drafted ask and x skips', () => {
    const t = setup();
    expect(askKey(key('s'), t.a)).toBeDefined();
    expect(askKey(key('x'), t.a)).toBeDefined();
    expect(t.send).toHaveBeenCalledTimes(1);
    expect(t.skip).toHaveBeenCalledTimes(1);
  });

  it('ignores s without a draft but still skips on x', () => {
    const t = setup({ has: false });
    expect(askKey(key('s'), t.a)).toBeUndefined();
    askKey(key('x'), t.a);
    expect(t.send).not.toHaveBeenCalled();
    expect(t.skip).toHaveBeenCalledTimes(1);
  });

  it('does nothing while busy or with a modifier held', () => {
    const t = setup({ busy: true });
    askKey(key('s'), t.a);
    askKey(key('x'), t.a);
    askKey(key('x', { metaKey: true }), setup().a);
    expect(t.send).not.toHaveBeenCalled();
    expect(t.skip).not.toHaveBeenCalled();
  });
});

describe('ask rows shared with the phone', () => {
  type Case = {
    name: string;
    row: ItemRow;
    now: number;
    queued: boolean;
    inQueue: boolean;
    status?: string;
    primary?: string;
    menu?: string[];
  };
  const cases: Case[] = JSON.parse(
    readFileSync(new URL('../../../../shared/fixtures/ask-rows.json', import.meta.url), 'utf8'),
  );
  for (const c of cases) {
    it(c.name, () => {
      expect(queued(c.row)).toBe(c.queued);
      expect(replyQueue([c.row], c.now).length === 1).toBe(c.inQueue);
      if (c.status)
        expect([askStatus(c.row), askPrimary(c.row), askMenu(c.row)]).toEqual([c.status, c.primary, c.menu] as never);
    });
  }
});

describe('titleless ask row', () => {
  it('shows the first text line as the row title and in the Re line', () => {
    const r = row('t', '', { title: null, text: '\nCan you check the invoice?\nMore detail' } as Partial<ItemRow>);
    const html = renderToStaticMarkup(<ReplyQueue rows={[r]} onAsk={() => {}} />);
    expect(html).toContain('<span class="lr-label">Can you check the invoice?</span>');
    expect(html).toContain('<b>Re</b>Can you check the invoice?');
  });
});
