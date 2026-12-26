import { beforeEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { HOUR } from '../../../shared/time.js';
import type { pushNtfy } from '../../../shared/node/ntfy.js';
import { openDb } from '../core/db.js';
import { applyChanges } from '../core/sync.js';
import {
  afterScan,
  autopilotConfig,
  autopilotState,
  leaveOut,
  replyHistory,
  replyNow,
  saveAutopilot,
  toPush,
  type NewAsk,
} from './autopilot.js';
import { awayDigest, dayDigest } from './digest.js';
import { askId, saveScan } from './slackSave.js';

const link = (u: string) => `https://x.slack.com/archives/C1/${u}`;
const DAYS = { from: '2027-01-11', to: '2027-01-15', backup: 'Kim' };
const NOW = new Date(2027, 0, 12, 10).getTime();
const MARCH = new Date(2027, 2, 9, 10).getTime();

let db: Database;
let posts: string[];
const post = async (url: string, text: string) => {
  posts.push(text);
  return `${url}/reply`;
};
const down = async () => {
  throw new Error('Slack down');
};
const push: typeof pushNtfy = async () => true;

const ask = (u: string, over: Partial<NewAsk> = {}): NewAsk => ({
  id: askId(link(u)),
  url: link(u),
  from: 'Per',
  chat: 'DM',
  title: `Answer ${u}`,
  quote: 'How?',
  urgent: false,
  draft: 'Use the guide.',
  tier: 'hold',
  ...over,
});
const set = (patch: Record<string, unknown>, now = NOW) => saveAutopilot(db, { ...autopilotConfig(db), ...patch }, now);
const scan = (asks: NewAsk[], now = NOW, send: (url: string, text: string) => Promise<string> = post) => {
  if (asks.length) saveScan(db, { chats: [], asks, answered: [] }, now);
  return afterScan(db, () => autopilotConfig(db), [], asks, now, send, push);
};
const row = (u: string) =>
  db.prepare('SELECT status, why, mode FROM replies WHERE id = ?').get(askId(link(u))) as Record<string, string>;

beforeEach(() => {
  db = openDb(':memory:');
  posts = [];
  applyChanges(db, [
    { table: 'pages', id: 'p1', profile: 'work', updated_at: 1, fields: { title: 'Guide', state: 'live' } },
    {
      table: 'facts',
      id: 'f1',
      profile: 'work',
      updated_at: 1,
      fields: { page_id: 'p1', text: 'It is in the guide.' },
    },
  ]);
  saveAutopilot(db, { enabled: true, auto_send: true, dry_run: false, away: DAYS });
});

describe('stop', () => {
  test.each([{ auto_send: false }, { enabled: false }])(
    'between two replies lets the second one stay: %p',
    async (off) => {
      const r = await scan([ask('u1'), ask('u2', { from: 'Ann' })], NOW, async (url, text) => {
        set(off);
        return post(url, text);
      });
      expect(posts.length).toBe(1);
      expect(r.held).toEqual(['Answer u1']);
      expect(row('u2').status).toBe('held');
    },
  );

  test('between two tries of failed replies lets the second one stay', async () => {
    await scan([ask('u1'), ask('u2', { from: 'Ann' })], NOW, down);
    await scan([], NOW + HOUR, async (url, text) => {
      set({ auto_send: false });
      return post(url, text);
    });
    expect(posts.length).toBe(1);
  });
});

describe('a failed reply', () => {
  test('from January is not sent during days away in March', async () => {
    await scan([ask('u1')], NOW, down);
    set({ away: { from: '2027-03-08', to: '2027-03-12', backup: '' } });
    await scan([], MARCH);
    expect(posts).toEqual([]);
    expect(row('u1').status).toBe('error');
  });

  test('is not sent for a request you finished or left out meanwhile', async () => {
    await scan([ask('u1'), ask('u2', { from: 'Ann' }), ask('u3', { from: 'Bo' })], NOW, down);
    applyChanges(db, [
      { table: 'items', id: askId(link('u1')), profile: 'work', updated_at: NOW + 1, fields: { status: 'done' } },
    ]);
    expect(
      autopilotState(db, NOW)
        .replies.filter((r) => r.trying)

        .map((r) => r.who)
        .sort(),
    ).toEqual(['Ann', 'Bo']);
    expect(leaveOut(db, askId(link('u2')))).toBe(true);
    expect(leaveOut(db, askId(link('u2')))).toBe(false);
    const r = await scan([], NOW + HOUR);
    expect(r.held).toEqual(['Answer u3']);
    expect(posts.length).toBe(1);
    expect(db.prepare('SELECT status FROM items WHERE id = ?').get(askId(link('u2')))).toEqual({ status: 'open' });
  });

  test('that you sent yourself goes out for real, also during a try', async () => {
    set({ dry_run: true });
    await scan([ask('u1')]);
    await expect(replyNow(db, autopilotConfig(db), askId(link('u1')), NOW, down)).rejects.toThrow('Slack down');
    await scan([], NOW + HOUR);
    expect(posts).toEqual(['Use the guide.']);
    expect(row('u1').status).toBe('sent');
  });
});

test('an urgent message with a sure answer gets no reply and is pushed', async () => {
  const a = ask('u1', { urgent: true, tier: 'answer', confidence: 1, claims: ['f1'] });
  const r = await scan([a]);
  expect(posts).toEqual([]);
  expect(r.skipped).toEqual(['Answer u1']);
  expect(toPush('away', autopilotConfig(db), [a])).toEqual([a]);
  expect(row('u1')).toMatchObject({ status: 'held', why: 'urgent' });
});

describe('a try', () => {
  test('leaves the first real reply to the same person and thread', async () => {
    set({ dry_run: true });
    expect((await scan([ask('u1'), ask('u2')])).held).toEqual(['Answer u1']);
    expect(posts).toEqual([]);
    set({ dry_run: false });
    const again = { ...ask('u3'), url: `${link('u3')}?thread_ts=u1&cid=C1` };
    await scan([again, ask('u4')], NOW + HOUR);
    expect(posts.length).toBe(1);
  });

  test('counts only during that try', async () => {
    set({ dry_run: true });
    await scan([ask('u1')]);
    set({ auto_send: false }, NOW + 1);
    expect((await scan([ask('u2')], NOW + 2)).held).toEqual([]);
    set({ auto_send: true }, NOW + 3);
    expect((await scan([ask('u3'), ask('u4')], NOW + 4)).held).toEqual(['Answer u3']);
  });

  test('is never told as sent', async () => {
    set({ dry_run: true });
    await scan([ask('u1')]);
    expect(replyHistory(db, 'Per')).toEqual([]);
    const pushes: string[] = [];
    const told: typeof pushNtfy = async (title, _sub, body) => {
      pushes.push(`${title}: ${body}`);
      return true;
    };
    const evening = NOW + 8 * HOUR;
    await awayDigest(db, autopilotConfig(db), evening, told);
    set({ auto_send: false });
    await dayDigest(db, autopilotConfig(db), evening, told);
    expect(pushes).toEqual(['Nobody got a reply: 0 would be answered, 1 would hear you are away, 0 left for you']);
  });
});
