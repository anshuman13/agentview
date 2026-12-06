import { describe, expect, it, vi } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ItemRow } from '../data/sync';

const realUi = await import('../../ui');
const snacks: string[] = [];
vi.mock('../../ui', () => ({
  ...realUi,
  toast: (t: string) => {
    snacks.push(t);
  },
}));
const { CLOSED, askKey, confirmOps, needRow } = await import('./NeedsYouSheet');
type Confirm = typeof CLOSED;

const ask = (extra: Partial<ItemRow> = {}) =>
  ({
    id: 'r1',
    profile: 'work',
    title: 'Can you share the eval numbers?',
    people: 'Mira Holt',
    source: 'slack',
    status: 'suggested',
    tags: '',
    draft: 'Sure, accuracy 87.2%',
    ...extra,
  }) as ItemRow;
const needs = { rows: [] } as never;

function setup(send = vi.fn(async () => ({ status: 'sent' as const, url: null }))) {
  let c: Confirm = CLOSED;
  const ops = confirmOps((x) => {
    c = x;
  }, send);
  const html = (r = ask()) => renderToStaticMarkup(<>{needRow(askKey(r), needs, [r], () => {}, c, ops)}</>);
  return {
    send,
    ops,
    html,
    get c() {
      return c;
    },
  };
}

describe('Up next ask Send', () => {
  it('shows a quiet Send and no draft until tapped, and the first tap posts nothing', () => {
    const t = setup();
    expect(t.html()).toContain('>Send</span></button>');
    expect(t.html()).not.toContain('87.2%');
    t.ops.open(askKey(ask()));
    expect(t.send).not.toHaveBeenCalled();
    const open = t.html();
    expect(open).toContain('Confirm reply');
    expect(open).toContain('Sure, accuracy 87.2%');
    expect(open).toContain('Mira Holt');
    expect(open).toContain('Cancel');
  });

  it('Cancel closes the block and posts nothing', () => {
    const t = setup();
    t.ops.open(askKey(ask()));
    t.ops.cancel();
    expect(t.c.key).toBeNull();
    expect(t.html()).not.toContain('Confirm reply');
    expect(t.send).not.toHaveBeenCalled();
  });

  it('Send posts the draft once and shows the shared snack', async () => {
    const t = setup();
    const key = askKey(ask());
    t.ops.open(key);
    await t.ops.send(key, ask());
    expect(t.send).toHaveBeenCalledTimes(1);
    expect(t.send).toHaveBeenCalledWith('r1', false, 'Sure, accuracy 87.2%');
    expect(snacks.at(-1)).toBe('Reply sent');
    expect(t.c.key).toBeNull();
  });

  it('an error keeps the block open with Retry', async () => {
    const t = setup(
      vi.fn(async () => {
        throw new Error('Slack token expired');
      }),
    );
    const key = askKey(ask());
    t.ops.open(key);
    await t.ops.send(key, ask());
    expect(t.c).toEqual({ key, busy: false, error: 'Slack token expired' });
    const html = t.html();
    expect(html).toContain('Not sent: Slack token expired');
    expect(html).toContain('Retry');
  });

  it('gives no Send to a needs-you ask, a Gmail ask or an ask with no draft', () => {
    const t = setup();
    for (const r of [ask({ tags: 'needs-you' }), ask({ source: 'gmail' }), ask({ draft: '' })])
      expect(t.html(r)).not.toContain('>Send</span></button>');
  });
});

describe('Up next ask title', () => {
  it('shows the first text line for an untitled ask and Untitled for a blank one', () => {
    const t = setup();
    expect(t.html(ask({ title: null as never, text: 'Call Ana\nabout beta' }))).toContain('Call Ana');
    expect(t.html(ask({ title: null as never, text: 'Call Ana\nabout beta' }))).not.toContain('about beta');
    expect(t.html(ask({ title: '  ', text: '' }))).toContain('Untitled');
    expect(t.html(ask({ title: 'Reply to Kim' }))).toContain('Reply to Kim');
  });
});
