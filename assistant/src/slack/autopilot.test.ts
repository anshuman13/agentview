import { describe, expect, test } from 'bun:test';
import {
  afterScan,
  escalated,
  channelAllowed,
  holdDue,
  modeOf,
  replyNow,
  sendReply,
  toPush,
  underCaps,
  type AutopilotInput,
  type NewAsk,
} from './autopilot.js';
import type { pushNtfy } from '../../../shared/node/ntfy.js';
import { ANSWERED } from './post.js';
import { openDb } from '../core/db.js';
import { applyChanges } from '../core/sync.js';
import { askId, saveScan, threadKey } from './slackSave.js';
import { HOUR } from '../../../shared/time.js';

const at = (d: number, h: number) => new Date(2026, 11, d, h).getTime();
const url = (u: string) => (u.startsWith('http') ? u : `https://x.slack.com/archives/C1/${u}`);
const awayDates = { from: '2026-12-20', to: '2027-01-05', backup: 'Kim' };
const away: AutopilotInput = {
  enabled: true,
  auto_send: true,
  dry_run: false,
  away: awayDates,
  escalate: ['Mia'],
};
const ask = (u: string, over: Partial<NewAsk> = {}): NewAsk => ({
  id: askId(url(u)),
  url: url(u),
  from: 'Per',
  chat: '#ai-help',
  title: `Answer ${u}`,
  quote: 'How?',
  urgent: false,
  draft: 'Use the guide.',
  tier: 'answer',
  confidence: 0.9,
  claims: ['f1'],
  ...over,
});
const posts: string[] = [];
const post = async (url: string, text: string) => {
  posts.push(`${url}: ${text}`);
  return `${url}/reply`;
};
const withAsks = (asks: NewAsk[], now: number) => {
  const db = openDb(':memory:');
  applyChanges(db, [
    { table: 'pages', id: 'p1', profile: 'work', updated_at: now, fields: { title: 'Guide', state: 'live' } },
    {
      table: 'facts',
      id: 'f1',
      profile: 'work',
      updated_at: now,
      fields: { page_id: 'p1', text: 'The guide covers it.' },
    },
  ]);
  saveScan(db, { chats: [], asks, answered: [] }, now);
  return db;
};

describe('modeOf', () => {
  test('off until enabled, assist outside the away window, away inside it', () => {
    expect(modeOf({}, at(22, 10))).toBe('off');
    expect(modeOf({ enabled: true }, at(22, 10))).toBe('assist');
    expect(modeOf(away, at(22, 10))).toBe('away');
    expect(modeOf(away, at(10, 10))).toBe('assist');
    expect(modeOf({ ...away, enabled: false }, at(22, 10))).toBe('off');
    expect(modeOf({ ...away, auto_send: false }, at(22, 10))).toBe('assist');
  });
});

test('DMs and watched channels are allowed, temp channels and others are not', () => {
  const watched = ['ai-help', 'tmp-rollout', 'temp-x'];
  expect(channelAllowed({}, watched, 'DM')).toBe(true);
  expect(channelAllowed({ dms: false }, watched, 'DM')).toBe(false);
  expect(channelAllowed({}, watched, '#ai-help')).toBe(true);
  expect(channelAllowed({}, watched, '#tmp-rollout')).toBe(false);
  expect(channelAllowed({}, watched, '#random')).toBe(false);
  expect(channelAllowed({ channels: ['random'] }, watched, '#random')).toBe(true);
});

describe('afterScan', () => {
  test('does nothing when off, only records tiers in assist mode', async () => {
    const now = at(10, 10);
    const db = withAsks([ask('u1')], now);
    posts.length = 0;
    expect(await afterScan(db, () => ({}), [], [ask('u1')], now, post)).toEqual({
      answered: [],
      held: [],
      skipped: [],
      followups: [],
    });
    expect(db.prepare('SELECT COUNT(*) AS n FROM replies').get()).toEqual({ n: 0 });
    await afterScan(db, () => ({ enabled: true }), [], [ask('u1')], now, post);
    expect(db.prepare('SELECT status, tier, mode FROM replies').get()).toEqual({
      status: 'held',
      tier: 'answer',
      mode: 'assist',
    });
    expect(posts).toEqual([]);
  });

  test('away: answers sure tier A asks with the marker, holds the rest once per person, skips escalated people and other channels', async () => {
    const now = at(22, 10);
    const asks = [
      ask('u1'),
      ask('u2', { from: 'Ann', tier: 'hold' }),
      ask('u3', { from: 'Ann', tier: 'hold' }),
      ask('u4', { from: 'Mia Berg' }),
      ask('u5', { chat: '#random' }),
      ask('u6', { confidence: 0.5 }),
    ];
    const db = withAsks(asks, now);
    posts.length = 0;
    const r = await afterScan(db, () => away, ['ai-help'], asks, now, post);
    expect(r.answered).toEqual(['Answer u1']);
    expect(r.held).toEqual(['Answer u2', 'Answer u6']);
    expect(r.skipped).toEqual(['Answer u3', 'Answer u4', 'Answer u5']);
    expect(posts[0]).toBe(
      url('u1') +
        ": (auto-reply from the owner's assistant: away until 5 January, Kim covers meanwhile) Use the guide.",
    );
    expect(posts[1]).toContain(`${url('u2')}: Hi, this is an auto-reply`);
    const item = (u: string) =>
      db.prepare('SELECT status, text FROM items WHERE id = ?').get(askId(url(u))) as { status: string; text: string };
    expect(item('u1').status).toBe('done');
    expect(item('u1').text).toContain(`Autopilot replied ${url('u1')}/reply: `);
    expect(item('u2').status).toBe('open');
    expect(db.prepare('SELECT status, url FROM replies WHERE id = ?').get(askId(url('u1')))).toEqual({
      status: 'sent',
      url: `${url('u1')}/reply`,
    });
    expect(db.prepare('SELECT status FROM replies WHERE id = ?').get(askId(url('u4')))).toEqual({ status: 'held' });
    expect(holdDue(db, 'ann', now + HOUR)).toBe(false);
    expect(holdDue(db, 'ann', now + 4 * 24 * HOUR)).toBe(true);
  });

  test('skips an ask someone else answered, before and at posting time', async () => {
    const now = at(22, 10);
    const asks = [ask('u1', { answered_by_other: true }), ask('u2')];
    const db = withAsks(asks, now);
    const r = await afterScan(
      db,
      () => away,
      ['ai-help'],
      asks,
      now,
      async () => ANSWERED,
    );
    expect(r).toEqual({ answered: [], held: [], skipped: ['Answer u1', 'Answer u2'], followups: [] });
    expect(db.prepare('SELECT status, why FROM replies WHERE id = ?').get(askId(url('u2')))).toEqual({
      status: 'skipped',
      why: 'someone else answered',
    });
    expect(db.prepare('SELECT status FROM items WHERE id = ?').get(askId(url('u2')))).toEqual({ status: 'open' });
    expect(toPush('assist', {}, asks).map((a) => a.title)).toEqual(['Answer u2']);
  });

  test('a tier answer with no live claim becomes a hold, and a second ask in an answered thread only pushes me', async () => {
    const now = at(22, 10);
    const asks = [ask('u1', { claims: ['gone'] }), ask('u2')];
    const db = withAsks(asks, now);
    posts.length = 0;
    const r = await afterScan(db, () => away, ['ai-help'], asks, now, post);
    expect(r).toEqual({ answered: ['Answer u2'], held: ['Answer u1'], skipped: [], followups: [] });
    expect(db.prepare('SELECT tier, claims FROM replies WHERE id = ?').get(askId(url('u2')))).toEqual({
      tier: 'answer',
      claims: '["f1"]',
    });
    const follow = ask('u3', { url: `${url('u2')}?thread_ts=u2&cid=C1` });
    saveScan(db, { chats: [], asks: [follow], answered: [] }, now + HOUR);
    const r2 = await afterScan(db, () => away, ['ai-help'], [follow], now + HOUR, post);
    expect(r2.skipped).toEqual(['Answer u3']);
    expect(r2.followups).toEqual([follow.id]);
    expect(toPush('away', away, [follow], r2.followups).map((a) => a.id)).toEqual([follow.id]);
    expect(posts.length).toBe(2);
    expect(threadKey('https://x.slack.com/archives/C9/p1700000000123456')).toBe('C9/1700000000.123456');
  });

  test('external asks escalate, and a second ask within 3 days of a holding note is pushed instead of silently skipped', async () => {
    const now = at(22, 10);
    const asks = [
      ask('u1', { external: true }),
      ask('u2', { from: 'Ann', tier: 'hold' }),
      ask('u3', { from: 'Ann', tier: 'hold' }),
    ];
    const db = withAsks(asks, now);
    posts.length = 0;
    const r = await afterScan(db, () => away, ['ai-help'], asks, now, post);
    expect(r).toEqual({
      answered: [],
      held: ['Answer u2'],
      skipped: ['Answer u1', 'Answer u3'],
      followups: [askId(url('u3'))],
    });
    expect(db.prepare('SELECT status, why FROM replies WHERE id = ?').get(askId(url('u3')))).toEqual({
      status: 'skipped',
      why: 'second ask within 3 days of a holding note',
    });
    expect(toPush('away', away, asks, r.followups).map((a) => a.title)).toEqual(['Answer u1', 'Answer u3']);
  });

  test('never replies twice to the same ask, and stops at the hourly cap', async () => {
    const now = at(22, 10);
    const db = withAsks([ask('u1')], now);
    posts.length = 0;
    await afterScan(db, () => away, ['ai-help'], [ask('u1')], now, post);
    await afterScan(db, () => away, ['ai-help'], [ask('u1')], now + 1, post);
    expect(posts.length).toBe(1);
    for (let i = 0; i < 9; i++)
      await sendReply(db, away, { id: `x${i}`, url: `x${i}`, from: 'P', chat: 'DM' }, 'answer', 'hi', now + i, post);
    expect(underCaps(db, now + 20)).toBe(false);
    const r = await afterScan(db, () => away, ['ai-help'], [ask('u9')], now + 20, post);
    expect(r.skipped).toEqual(['Answer u9']);
  });

  test('retries a failed post on the next scans, then pushes me once after the third failure', async () => {
    const now = at(22, 10);
    const asks = [ask('u1')];
    const db = withAsks(asks, now);
    const down = async () => {
      throw new Error('Slack down');
    };
    const pushes: string[] = [];
    const push: typeof pushNtfy = async (title, _sub, _body, _url, _actions, extra) => {
      pushes.push(title);
      expect(extra).toEqual({ kind: 'failed', target: { type: 'task', id: askId(url('u1')), profile: 'work' } });
      return true;
    };
    await afterScan(db, () => away, ['ai-help'], asks, now, down, push);
    const r2 = await afterScan(db, () => away, ['ai-help'], [], now + HOUR, down, push);
    expect(r2.answered).toEqual([]);
    expect(db.prepare('SELECT tries FROM replies WHERE id = ?').get(askId(url('u1')))).toEqual({ tries: 2 });
    await afterScan(db, () => away, ['ai-help'], [], now + 2 * HOUR, down, push);
    expect(pushes).toEqual([]);
    await afterScan(db, () => away, ['ai-help'], [], now + 3 * HOUR, down, push);
    expect(pushes).toEqual(['Reply failed 3 times']);
    await afterScan(db, () => away, ['ai-help'], [], now + 4 * HOUR, down, push);
    expect(pushes.length).toBe(1);
    posts.length = 0;
    const db2 = withAsks(asks, now);
    await afterScan(db2, () => away, ['ai-help'], asks, now, down, push);
    const r = await afterScan(db2, () => away, ['ai-help'], [], now + HOUR, post, push);
    expect(r.answered).toEqual(['Answer u1']);
    expect(db2.prepare('SELECT status FROM replies WHERE id = ?').get(askId(url('u1')))).toEqual({ status: 'sent' });
  });

  test('does not post an away reply that failed once the away window has ended', async () => {
    const now = at(22, 10);
    const asks = [ask('u1')];
    const db = withAsks(asks, now);
    await afterScan(
      db,
      () => away,
      ['ai-help'],
      asks,
      now,
      async () => {
        throw new Error('Slack down');
      },
    );
    posts.length = 0;
    const r = await afterScan(db, () => away, ['ai-help'], [], new Date(2027, 0, 10, 10).getTime(), post);
    expect(r.answered).toEqual([]);
    expect(posts).toEqual([]);
  });
});

describe('replyNow', () => {
  test('posts the stored draft as my own reply and closes the ask; nothing without a draft', async () => {
    const now = at(10, 10);
    const db = withAsks([ask('u1', { tier: 'hold', draft: 'Will look at it.' }), ask('u2', { draft: undefined })], now);
    posts.length = 0;
    expect(await replyNow(db, { enabled: true, dry_run: false }, askId(url('u1')), now, post)).toEqual({
      status: 'sent',
      url: `${url('u1')}/reply`,
    });
    expect(posts).toEqual([`${url('u1')}: Will look at it.`]);
    expect(db.prepare('SELECT tier FROM replies WHERE id = ?').get(askId(url('u1')))).toEqual({ tier: 'hold' });
    expect(db.prepare('SELECT status FROM items WHERE id = ?').get(askId(url('u1')))).toEqual({ status: 'done' });
    expect(await replyNow(db, { enabled: true, dry_run: false }, askId(url('u1')), now, post)).toEqual({
      status: 'sent',
      url: null,
    });
    expect(await replyNow(db, { enabled: true, dry_run: false }, askId(url('u2')), now, post)).toBeNull();
    expect(posts.length).toBe(1);
  });
});

test('escalated matches whole names or exact user ids, and always the manager', () => {
  const c: AutopilotInput = { escalate: ['Mia', 'U0ABC1234'], manager: 'Bo Li' };
  expect(escalated(c, 'Mia Berg')).toBe(true);
  expect(escalated(c, 'Jeremia Holm')).toBe(false);
  expect(escalated(c, 'Someone', 'U0ABC1234')).toBe(true);
  expect(escalated(c, 'U0ABC1234 fan')).toBe(false);
  expect(escalated(c, 'bo li')).toBe(true);
  expect(escalated({}, 'Mia')).toBe(false);
});

test('a Send that failed in assist mode is posted again on the next scan', async () => {
  const now = new Date(2026, 10, 4, 10).getTime();
  const asks = [ask('r1')];
  const db = withAsks(asks, now);
  const assist: AutopilotInput = { enabled: true };
  await afterScan(db, () => assist, ['ai-help'], asks, now, post);
  await expect(
    replyNow(db, assist, asks[0].id, now + 1, async () => {
      throw new Error('no connector');
    }),
  ).rejects.toThrow('no connector');
  expect(db.prepare('SELECT status FROM items WHERE id = ?').get(asks[0].id)).toEqual({ status: 'open' });
  const before = posts.length;
  const out = await afterScan(db, () => assist, ['ai-help'], [], now + 2, post);
  expect(out.answered).toEqual(['Answer r1']);
  expect(posts.length).toBe(before + 1);
  expect(db.prepare('SELECT status FROM replies WHERE id = ?').get(asks[0].id)).toEqual({ status: 'sent' });
  expect(db.prepare('SELECT status FROM items WHERE id = ?').get(asks[0].id)).toEqual({ status: 'done' });
});
