import { describe, expect, test } from 'bun:test';
import { openDb, setMeta } from '../core/db.js';
import { askPush, pushHours, scanDue, scanPrompt, sinceOf, summarizeSlack } from './slack.js';
import { DAY } from '../../../shared/time.js';
import { failedReplies } from './autopilot.js';
import {
  Ask,
  Ignored,
  askId,
  askTags,
  briefTaskChanges,
  buildAskText,
  saveScan,
  skipAsk,
  suggestOpenAsks,
} from './slackSave.js';
import { applyChanges } from '../core/sync.js';

const at = (d: number, h: number, m = 0) => new Date(2026, 9, d, h, m).getTime();
// Each url gets its own topic, so asks are not taken for repeats of each other.
const topic = (url: string) => `${url.replace(/\W/g, '')}topic`;
const ask = (url: string, urgent = false) => ({
  url,
  from: 'Kim',
  chat: '#ai',
  title: `Answer ${topic(url)}`,
  quote: 'Can you check?',
  urgent,
});
const item = (db: ReturnType<typeof openDb>, url: string) =>
  db.prepare('SELECT status, source, people FROM items WHERE id = ?').get(askId(url)) as {
    status: string;
    source: string;
    people: string;
  } | null;

describe('scan prompt and counts', () => {
  test('lists recently closed asks and counts messages read', () => {
    const db = openDb(':memory:');
    const r = saveScan(
      db,
      {
        chats: [
          { id: 'C1', name: '#ai', kind: 'channel', summary: 'Talk.', new_messages: 4 },
          { id: 'C2', name: '#x', kind: 'channel', summary: 'Quiet.', new_messages: 0 },
          { id: 'D1', name: 'Kim', kind: 'dm', summary: 'Hi.', new_messages: 2 },
        ],
        asks: [ask('u1'), ask('u2')],
        answered: [],
      },
      at(27, 10),
    );
    expect(r.messages).toBe(6);
    saveScan(db, { chats: [], asks: [], answered: ['u1'] }, at(27, 11));
    const prompt = scanPrompt(db, { me: 'U1', domain: 'x.slack.com', channels: [] }, at(27, 9), at(28, 10));
    const [open, closed] = prompt.split('Recently closed asks');
    expect(closed).toContain(`[${askId('u1')}] Answer u1topic`);
    expect(open).toContain(`[${askId('u2')}]`);
    expect(open).not.toContain(askId('u1'));
  });

  test('lists closed asks and tasks of any source from the last 30 days', () => {
    const db = openDb(':memory:');
    const now = at(28, 10);
    const add = (id: string, source: string, status: string, age: number) =>
      applyChanges(db, [
        {
          table: 'items',
          id,
          profile: 'work',
          updated_at: now - age * DAY,
          fields: { title: `Task ${id}`, source, status },
        },
      ]);
    add('job1', 'job', 'dismissed', 20);
    add('gm1', 'gmail', 'done', 5);
    add('old1', 'slack', 'done', 40);
    add('cal1', 'calendar', 'done', 2);
    const closed = scanPrompt(db, { me: 'U1', domain: 'x.slack.com', channels: [] }, at(27, 9), now)
      .split('Recently closed asks')[1]
      .split('Tracked tasks:')[0];
    expect(closed).toContain('[job1]');
    expect(closed).toContain('[gm1]');
    expect(closed).not.toContain('[old1]');
    expect(closed).not.toContain('[cal1]');
  });

  test('lists text-only tasks by their first line', () => {
    const db = openDb(':memory:');
    const now = at(28, 10);
    applyChanges(db, [
      {
        table: 'items',
        id: 'h1',
        profile: 'work',
        updated_at: now,
        fields: { text: 'Send the deck\nto Ada', status: 'open' },
      },
    ]);
    const tracked = scanPrompt(db, { me: 'U1', domain: 'x.slack.com', channels: [] }, at(27, 9), now).split(
      'Tracked tasks:',
    )[1];
    expect(tracked).toContain('[h1] Send the deck');
    expect(tracked).not.toContain('] null');
  });

  test('lists text-only open asks by their first line', () => {
    const db = openDb(':memory:');
    const now = at(28, 10);
    applyChanges(db, [
      {
        table: 'items',
        id: 'a1',
        profile: 'work',
        updated_at: now,
        fields: { text: 'Send the deck\nto Ada', source: 'slack', status: 'open', people: 'Ada' },
      },
    ]);
    const open = scanPrompt(db, { me: 'U1', domain: 'x.slack.com', channels: [] }, at(27, 9), now)
      .split('Open asks:')[1]
      .split('Open promises:')[0];
    expect(open).toContain(': Send the deck');
    expect(open).not.toContain(': null');
  });

  test('lists open asks of any age', () => {
    const db = openDb(':memory:');
    saveScan(db, { chats: [], asks: [ask('old')], answered: [] }, at(27, 10));
    db.prepare('UPDATE items SET updated_at = ? WHERE id = ?').run(at(28, 10) - 30 * DAY, askId('old'));
    expect(scanPrompt(db, { me: 'U1', domain: 'x.slack.com', channels: [] }, at(27, 9), at(28, 10))).toContain(
      `[${askId('old')}]`,
    );
  });

  test('lists only the 60 newest open asks', () => {
    const db = openDb(':memory:');
    const urls = Array.from({ length: 70 }, (_, i) => `https://x.test/a${i}`);
    saveScan(db, { chats: [], asks: urls.map((u) => ask(u)), answered: [] }, at(27, 10));
    urls.forEach((u, i) => {
      db.prepare('UPDATE items SET updated_at = ? WHERE id = ?').run(at(1, 0) + (i * DAY) / 10, askId(u));
    });
    const open = scanPrompt(db, { me: 'U1', domain: 'x.slack.com', channels: [] }, at(27, 9), at(28, 10))
      .split('Open asks:')[1]
      .split('Open promises:')[0];
    expect(urls.filter((u) => open.includes(`[${askId(u)}]`))).toEqual(urls.slice(10));
  });
});

describe('ignored today', () => {
  const ig = (n: string, gist = 'Thanks') => ({ url: `https://x.test/${n}`, from: 'Kim', gist });
  const rows = (db: ReturnType<typeof openDb>) =>
    (
      JSON.parse((db.prepare("SELECT rows FROM briefs WHERE id = 'slack-ignored'").get() as { rows: string }).rows) as {
        url: string;
      }[]
    ).map((e) => e.url.slice(-1));
  const scan = (
    db: ReturnType<typeof openDb>,
    ignored: ReturnType<typeof ig>[] | undefined,
    d: number,
    h: number,
    asks: ReturnType<typeof ask>[] = [],
  ) => saveScan(db, { chats: [], asks, answered: [], ignored }, at(d, h));

  test('saves, merges and drops the day before', () => {
    const db = openDb(':memory:');
    scan(db, [ig('a'), ig('b')], 27, 10);
    expect(rows(db)).toEqual(['a', 'b']);
    scan(db, [ig('b', 'Again'), ig('c')], 27, 11);
    expect(rows(db)).toEqual(['a', 'b', 'c']);
    scan(db, [ig('d')], 28, 10);
    expect(rows(db)).toEqual(['d']);
  });

  test('drops bad entries and ones that became asks', () => {
    const db = openDb(':memory:');
    scan(db, [ig('s')], 27, 9, [ask('https://x.test/s')]);
    skipAsk(db, askId('https://x.test/s'));
    scan(db, [{ url: 'javascript:1', from: 'Kim', gist: 'x' }, ig('g', '  '), ig('s'), ig('n'), ig('a')], 27, 10, [
      ask('https://x.test/a'),
    ]);
    expect(rows(db)).toEqual(['n']);
  });

  test('a scan without ignored leaves the row alone', () => {
    const db = openDb(':memory:');
    scan(db, [ig('a')], 27, 10);
    const before = db.prepare("SELECT updated_at FROM briefs WHERE id = 'slack-ignored'").get();
    scan(db, undefined, 27, 11);
    expect(db.prepare("SELECT updated_at FROM briefs WHERE id = 'slack-ignored'").get()).toEqual(before);
  });

  test('asks the model for ignored and checks the gist', () => {
    expect(
      scanPrompt(openDb(':memory:'), { me: 'U1', domain: 'x.slack.com', channels: [] }, at(27, 9), at(28, 10)),
    ).toContain('In ignored, list each DM or mention');
    expect(Ignored.safeParse({ url: 'https://x.test/a', from: 'Kim' }).success).toBe(false);
  });
});

describe('saveScan', () => {
  test('keeps untouched asks open past a week', () => {
    const db = openDb(':memory:');
    saveScan(db, { chats: [], asks: [ask('u1')], answered: [] }, at(10, 10));
    saveScan(db, { chats: [], asks: [ask('u2')], answered: [] }, at(15, 10));
    saveScan(db, { chats: [], asks: [], answered: [] }, at(18, 11));
    expect(item(db, 'u1')?.status).toBe('open');
    expect(item(db, 'u2')?.status).toBe('open');
  });

  test('saves chats and new asks as open tasks, and returns only new urgent asks', () => {
    const db = openDb(':memory:');
    const { added, urgent } = saveScan(
      db,
      {
        chats: [{ id: 'C1', name: '#ai', kind: 'channel', summary: 'Talk.' }],
        asks: [ask('u1', true), ask('u2')],
        answered: [],
      },
      at(27, 10),
    );
    expect(added).toBe(2);
    expect(urgent.map((a) => a.url)).toEqual(['u1']);
    expect(item(db, 'u1')).toEqual({ status: 'open', source: 'slack', people: 'Kim · #ai' });
    expect(db.prepare("SELECT summary FROM chats WHERE id = 'C1'").get()).toEqual({ summary: 'Talk.' });
    expect(saveScan(db, { chats: [], asks: [ask('u1', true)], answered: [] }, at(27, 11))).toEqual({
      chats: 0,
      added: 0,
      urgent: [],
      said: 0,
      messages: 0,
      newAsks: [],
    });
  });

  test('skips repeats of a dismissed ask from another message, and asks in a DM I answered last', () => {
    const db = openDb(':memory:');
    const dm = (url: string, title: string) => ({
      url,
      from: 'Kim',
      chat: 'DM',
      title,
      quote: 'Can you?',
      urgent: false,
    });
    saveScan(db, { chats: [], asks: [dm('u1', 'Give input on interview prep')], answered: [] }, at(27, 10));
    db.prepare("UPDATE items SET status = 'dismissed' WHERE id = ?").run(askId('u1'));
    expect(
      saveScan(
        db,
        {
          chats: [],
          asks: [dm('u2', 'Provide input on the interview prep'), dm('u3', 'Book the offsite venue')],
          answered: [],
        },
        at(27, 11),
      ).added,
    ).toBe(1);
    const chat = { id: 'D1', name: 'Kim', kind: 'dm' as const, summary: 'I answered.', waiting: false };
    expect(saveScan(db, { chats: [chat], asks: [dm('u4', 'Review the budget')], answered: [] }, at(27, 12)).added).toBe(
      0,
    );
  });

  test('skips an ask answered in the same scan', () => {
    const db = openDb(':memory:');
    expect(saveScan(db, { chats: [], asks: [ask('u1'), ask('u2')], answered: ['u1'] }, at(27, 10)).added).toBe(1);
    expect(item(db, 'u1')).toBeNull();
  });

  test("a reply in a DM closes that person's DM asks, not channel asks", () => {
    const db = openDb(':memory:');
    saveScan(
      db,
      { chats: [], asks: [{ ...ask('u1'), chat: 'DM', title: 'Review the doc' }, ask('u2')], answered: [] },
      at(27, 10),
    );
    saveScan(
      db,
      {
        chats: [{ id: 'D1', name: 'kim', kind: 'dm', summary: 'I answered.', waiting: false }],
        asks: [],
        answered: [],
      },
      at(27, 11),
    );
    expect(item(db, 'u1')?.status).toBe('done');
    expect(item(db, 'u2')?.status).toBe('open');
  });

  test('closes answered asks, replied DMs and kept promises with the evidence and auto-done, and leaves a kept-open one open', () => {
    const db = openDb(':memory:');
    const u = (n: string) => `https://x.slack.com/archives/C1/p${n}`;
    saveScan(
      db,
      {
        chats: [],
        asks: [ask(u('1')), { ...ask(u('2')), chat: 'DM', title: 'Review the doc' }, ask(u('3'))],
        said: [{ url: u('4'), to: 'Kim', chat: '#ai', title: 'Send the report', quote: 'Will do' }],
        answered: [],
      },
      at(27, 10),
    );
    applyChanges(db, [
      { table: 'items', id: askId(u('3')), profile: 'work', updated_at: at(27, 10, 30), fields: { tags: 'keep-open' } },
    ]);
    saveScan(
      db,
      {
        chats: [
          {
            id: 'D1',
            name: 'Kim',
            kind: 'dm',
            summary: 'I answered.',
            waiting: false,
            url: 'https://x.slack.com/archives/D1',
          },
        ],
        asks: [],
        answered: [u('1'), u('3')],
        fulfilled: [u('4')],
      },
      at(27, 11),
    );
    const row = (id: string) =>
      db.prepare('SELECT status, text, tags FROM items WHERE id = ?').get(id) as {
        status: string;
        text: string;
        tags: string | null;
      };
    expect(row(askId(u('1')))).toEqual({
      status: 'done',
      text: `Can you check?\n\nClosed by the done check: Answered in Slack ${u('1')}`,
      tags: 'auto-done',
    });
    expect(row(askId(u('2'))).text).toEndWith(
      'Closed by the done check: Replied in the DM https://x.slack.com/archives/D1',
    );
    expect(row(askId(u('2'))).tags).toBe('auto-done');
    expect(row(`said:${askId(u('4'))}`)).toEqual({
      status: 'done',
      text: `Will do\n\nClosed by the done check: Done in Slack ${u('4')}`,
      tags: 'auto-done',
    });
    expect(row(askId(u('3')))).toEqual({ status: 'open', text: 'Can you check?', tags: 'keep-open' });
  });

  test('keeps different short asks apart, and an ask apart from my promise on it', () => {
    const db = openDb(':memory:');
    const dm = (url: string, title: string) => ({
      url,
      from: 'Kim',
      chat: 'DM',
      title,
      quote: 'Can you?',
      urgent: false,
    });
    const r = saveScan(
      db,
      {
        chats: [],
        asks: [dm('u1', 'Review the doc'), dm('u2', 'Review the budget'), dm('u3', 'Send Kim the report')],
        said: [{ url: 'u4', to: 'Kim', chat: 'DM', title: 'Send the report', quote: 'Will do' }],
        answered: [],
      },
      at(27, 10),
    );
    expect([r.added, r.said]).toEqual([3, 1]);
  });

  test('stores only web permalinks', () => {
    const db = openDb(':memory:');
    saveScan(
      db,
      {
        chats: [],
        asks: [ask('https://x.test/1'), ask('javascript:alert(1)'), ask('https://x.test/2; http, Go, https://y.test')],
        answered: [],
      },
      at(27, 10),
    );
    const url = (u: string) =>
      (db.prepare('SELECT source_url FROM items WHERE id = ?').get(askId(u)) as { source_url: string | null })
        .source_url;
    expect(url('https://x.test/1')).toBe('https://x.test/1');
    expect(url('javascript:alert(1)')).toBeNull();
    expect(url('https://x.test/2; http, Go, https://y.test')).toBeNull();
  });

  test('keeps the summary of a chat with no new messages', () => {
    const db = openDb(':memory:');
    saveScan(
      db,
      {
        chats: [{ id: 'C1', name: '#ai', kind: 'channel', summary: 'Talk.', new_messages: 3 }],
        asks: [],
        answered: [],
      },
      at(27, 10),
    );
    saveScan(
      db,
      {
        chats: [{ id: 'C1', name: '#ai', kind: 'channel', summary: 'No new messages.', new_messages: 0 }],
        asks: [],
        answered: [],
      },
      at(27, 11),
    );
    expect(db.prepare("SELECT summary FROM chats WHERE id = 'C1'").get()).toEqual({ summary: 'Talk.' });
  });

  test('keeps the waiting flag on DMs only', () => {
    const db = openDb(':memory:');
    saveScan(
      db,
      {
        chats: [
          { id: 'D1', name: 'Kim', kind: 'dm', summary: 'Asks for the doc.', waiting: true },
          { id: 'D2', name: 'Ola', kind: 'dm', summary: 'Thanked me.' },
          { id: 'C1', name: '#ai', kind: 'channel', summary: 'Talk.', waiting: true },
        ],
        asks: [],
        answered: [],
      },
      at(27, 10),
    );
    expect(db.prepare('SELECT id, waiting FROM chats ORDER BY id').all()).toEqual([
      { id: 'C1', waiting: null },
      { id: 'D1', waiting: 1 },
      { id: 'D2', waiting: 0 },
    ]);
  });

  test('clears a DM still waiting after 3 days without a new message', () => {
    const db = openDb(':memory:');
    saveScan(
      db,
      {
        chats: [
          { id: 'D1', name: 'Kim', kind: 'dm', summary: 'Asks for the doc.', waiting: true },
          { id: 'D2', name: 'Ola', kind: 'dm', summary: 'Asks again.', waiting: true },
        ],
        asks: [],
        answered: [],
      },
      at(23, 10),
    );
    saveScan(
      db,
      { chats: [{ id: 'D2', name: 'Ola', kind: 'dm', summary: 'Asks again.', waiting: true }], asks: [], answered: [] },
      at(26, 10),
    );
    saveScan(db, { chats: [], asks: [], answered: [] }, at(27, 10));
    expect(db.prepare('SELECT id, waiting FROM chats ORDER BY id').all()).toEqual([
      { id: 'D1', waiting: 0 },
      { id: 'D2', waiting: 1 },
    ]);
  });

  test('does not add an ask someone else already answered', () => {
    const db = openDb(':memory:');
    saveScan(db, { chats: [], asks: [{ ...ask('u1'), answered_by_other: true }, ask('u2')], answered: [] }, at(27, 10));
    expect(db.prepare("SELECT id FROM items WHERE status = 'open'").all()).toEqual([{ id: askId('u2') }]);
  });

  test('moves undated open slack asks to suggested once and leaves other tasks alone', () => {
    const db = openDb(':memory:');
    const ins = db.prepare(
      "INSERT INTO items (id, profile, version, updated_at, title, source, status, at) VALUES (?, 'work', 1, 0, 't', 'slack', 'open', ?)",
    );
    ins.run(askId('u1'), null);
    ins.run(`said:${askId('u2')}`, null);
    ins.run('rand123', null);
    ins.run(askId('u3'), 5);
    suggestOpenAsks(db, 1000);
    const expected = [
      { id: 'rand123', status: 'open' },
      { id: `said:${askId('u2')}`, status: 'open' },
      { id: askId('u1'), status: 'suggested' },
      { id: askId('u3'), status: 'open' },
    ];
    expect(db.prepare('SELECT id, status FROM items ORDER BY id').all()).toEqual(expected);
    expect(db.prepare('SELECT updated_at FROM items WHERE id = ?').get(askId('u1'))).toEqual({ updated_at: 1000 });
    db.prepare("UPDATE items SET status = 'open' WHERE id = ?").run(askId('u1'));
    suggestOpenAsks(db, 2000);
    expect(db.prepare('SELECT status FROM items WHERE id = ?').get(askId('u1'))).toEqual({ status: 'open' });
  });

  test('fulfilled closes the matching promise and leaves another open', () => {
    const db = openDb(':memory:');
    const said = (url: string) => ({
      url,
      to: 'Kim',
      chat: '#ai',
      title: `Send ${topic(url)}`,
      quote: 'I will send it',
    });
    saveScan(
      db,
      { chats: [], asks: [], answered: [], said: [said('https://x.test/1'), said('https://x.test/2')] },
      at(27, 10),
    );
    expect(scanPrompt(db, { me: 'U1', domain: 'x.slack.com', channels: [] }, at(27, 9), at(27, 10))).toContain(
      'Open promises:\n- [said:',
    );
    saveScan(db, { chats: [], asks: [], answered: [], fulfilled: ['https://x.test/1'] }, at(27, 11));
    const st = (u: string) =>
      (db.prepare('SELECT status FROM items WHERE id = ?').get(`said:${askId(u)}`) as { status: string }).status;
    expect([st('https://x.test/1'), st('https://x.test/2')]).toEqual(['done', 'open']);
  });

  test('closes every ask I answered in Slack', () => {
    const db = openDb(':memory:');
    saveScan(db, { chats: [], asks: [ask('u1'), ask('u2')], answered: [] }, at(27, 10));
    saveScan(db, { chats: [], asks: [], answered: ['u1', 'u2'] }, at(27, 11));
    expect(item(db, 'u1')?.status).toBe('done');
    expect(item(db, 'u2')?.status).toBe('done');
  });

  test('adds new Slack details to open tasks once, and skips closed ones', () => {
    const db = openDb(':memory:');
    saveScan(db, { chats: [], asks: [ask('u1'), ask('u2')], answered: [] }, at(27, 9));
    saveScan(db, { chats: [], asks: [], answered: ['u2'] }, at(27, 10));
    const detail = (id: string, url: string) => ({ id, note: 'Due Friday.', from: 'Ola', url });
    saveScan(
      db,
      {
        chats: [],
        asks: [],
        answered: [],
        details: [
          detail(askId('u1'), 'm1'),
          detail(askId('u1'), 'm1'),
          detail(askId('u2'), 'm2'),
          detail('nope', 'm3'),
        ],
      },
      at(27, 11),
    );
    saveScan(db, { chats: [], asks: [], answered: [], details: [detail(askId('u1'), 'm1')] }, at(27, 12));
    const text = (url: string) =>
      (db.prepare('SELECT text FROM items WHERE id = ?').get(askId(url)) as { text: string }).text;
    expect(text('u1')).toBe('Can you check?\n\nOla on Slack: Due Friday. m1');
    expect(text('u2')).toBe('Can you check?\n\nClosed by the done check: Answered in Slack u2');
  });
});

test('reads every quarter hour on weekday working hours', () => {
  expect(scanDue(0, at(27, 10))).toBe(true);
  expect(scanDue(at(27, 10, 1), at(27, 10, 14))).toBe(false);
  expect(scanDue(at(27, 10, 1), at(27, 10, 15))).toBe(true);
  expect(scanDue(0, at(27, 20))).toBe(false);
  expect(scanDue(0, at(31, 10))).toBe(false);
});

test('away mode reads every day until 22:00 and pushes on weekends', () => {
  expect(scanDue(0, at(31, 10), true)).toBe(true);
  expect(scanDue(0, at(27, 21), true)).toBe(true);
  expect(scanDue(0, at(27, 22), true)).toBe(false);
  expect(pushHours({}, at(31, 10))).toBe(false);
  expect(pushHours({}, at(31, 10), true)).toBe(true);
  expect(pushHours({}, at(31, 18), true)).toBe(false);
});

describe('sinceOf', () => {
  test('slack:last 4 days back gives a 4 day window, capped at 7', () => {
    const db = openDb(':memory:');
    const now = at(28, 10);
    setMeta(db, 'slack:last', String(now - 4 * DAY));
    expect(now - sinceOf(db, now)).toBe(4 * DAY);
    setMeta(db, 'slack:last', String(now - 20 * DAY));
    expect(now - sinceOf(db, now)).toBe(7 * DAY);
  });

  test('never reaches before the away start', () => {
    const db = openDb(':memory:');
    const now = at(28, 10);
    setMeta(db, 'slack:last', String(now - 4 * DAY));
    expect(sinceOf(db, now, now - DAY)).toBe(now - DAY);
    expect(sinceOf(db, now, 0)).toBe(now - 4 * DAY);
  });
});

describe('askPush', () => {
  const base = {
    id: 'a1',
    url: 'https://x.slack.com/archives/C1/p1',
    from: 'Kim',
    chat: '#ai',
    title: 'Answer Kim',
    quote: 'Can you check?',
    urgent: false,
    draft: 'Yes, see the guide.',
  };
  test('a draft in assist mode gets Send reply; a hold gets a Needs you title and no Send', () => {
    const p = askPush(base, 'assist');
    expect(p.title).toBe('Kim: Answer Kim');
    expect(p.actions).toContain('Send reply');
    expect(p.body).toContain('Reply: Yes, see the guide.');
    expect(p.actions).toContain('Skip, ');
    expect(p.actions).not.toContain('Make task');
    expect(p.actions.split(';').length).toBe(3);
    expect(askPush(base, 'assist', 'From Support FAQ: The guide covers it.').body).toContain(
      'Reply: Yes, see the guide.\nFrom Support FAQ: The guide covers it.',
    );
    expect(
      askPush({ ...base, tier: 'answer', confidence: 0.9 }, 'assist', 'From Support FAQ: The guide covers it.').body,
    ).toContain('\nFAQ answer, 90% sure. From Support FAQ: The guide covers it.');
    const h = askPush({ ...base, tier: 'hold', draft: 'I will look at it today.' }, 'assist');
    expect(h.title).toBe('Needs you, Kim: Answer Kim');
    expect(h.actions).not.toContain('Send reply');
    expect(h.actions).not.toContain('Make task');
    expect(h.actions).toContain('Skip');
    expect(h.body).toContain('Needs you: I will look at it today.');
    expect(askPush(base, 'away').actions).not.toContain('Send reply');
    const e = askPush({ ...base, tier: 'hold', draft: '' }, 'assist');
    expect(e.title).toBe('Needs you, Kim: Answer Kim');
    expect(e.body).toBe('Can you check?');
    expect(e.actions).not.toContain('Make task');
    expect(e.actions).not.toContain('Send reply');
  });

  test('askTags marks a sure answer on a live claim as faq and a hold as needs-you', () => {
    const db = openDb(':memory:');
    applyChanges(db, [
      { table: 'pages', id: 'p1', profile: 'work', updated_at: 1, fields: { title: 'Support FAQ', state: 'live' } },
      {
        table: 'facts',
        id: 'f1',
        profile: 'work',
        updated_at: 1,
        fields: { page_id: 'p1', text: 'The guide covers it.' },
      },
    ]);
    expect(askTags(db, { tier: 'answer', confidence: 0.9, claims: ['f1'] })).toBe('faq');
    expect(askTags(db, { tier: 'answer', confidence: 0.6, claims: ['f1'] })).toBeNull();
    expect(askTags(db, { tier: 'answer', confidence: 0.9, claims: ['gone'] })).toBeNull();
    expect(askTags(db, { tier: 'hold', confidence: 0.9, claims: ['f1'] })).toBe('needs-you');
  });

  test('skipAsk closes the ask, drops its draft and marks the reply skipped', () => {
    const db = openDb(':memory:');
    db.prepare(
      "INSERT INTO items (id, profile, version, updated_at, title, source, status, draft) VALUES ('a1', 'work', 1, 0, 'Answer Kim', 'slack', 'suggested', 'Yes.')",
    ).run();
    db.prepare("INSERT INTO replies (profile, id, status, at) VALUES ('work', 'a1', 'held', 0)").run();
    expect(skipAsk(db, 'a1', 'too long', 5)).toBe(true);
    expect(db.prepare('SELECT status, draft FROM items WHERE id = ?').get('a1')).toEqual({
      status: 'done',
      draft: null,
    });
    expect(db.prepare('SELECT status, why, draft_text, skip_reason FROM replies WHERE id = ?').get('a1')).toEqual({
      status: 'skipped',
      why: 'skipped',
      draft_text: 'Yes.',
      skip_reason: 'too long',
    });
    expect(skipAsk(db, 'nope')).toBe(false);
  });

  test('skipAsk stops the retry of a failed post', () => {
    const db = openDb(':memory:');
    db.prepare(
      "INSERT INTO items (id, profile, version, updated_at, title, source, status, draft) VALUES ('a1', 'work', 1, 0, 'Answer Kim', 'slack', 'suggested', 'Yes.')",
    ).run();
    db.prepare(
      "INSERT INTO replies (profile, id, status, text, tries, at) VALUES ('work', 'a1', 'error', 'Yes.', 1, 0)",
    ).run();
    skipAsk(db, 'a1', '', 5);
    expect(db.prepare('SELECT status FROM replies WHERE id = ?').get('a1')).toEqual({ status: 'skipped' });
    expect(failedReplies(db, 'assist')).toEqual([]);
  });
});

describe('ask steps', () => {
  const text = (db: ReturnType<typeof openDb>, url: string) =>
    (db.prepare('SELECT text FROM items WHERE id = ?').get(askId(url)) as { text: string }).text;
  const step = (t: string, done = false) => ({ text: t, done });

  test('writes the quote and the steps once', () => {
    const db = openDb(':memory:');
    const a = {
      ...ask('u1'),
      quote: ' Can I get a seat? ',
      steps: [step('Found the FAQ link', true), step('Grant the seat')],
    };
    saveScan(db, { chats: [], asks: [a], answered: [] }, at(27, 10));
    expect(text(db, 'u1')).toBe('Can I get a seat?\n\n- [x] Found the FAQ link\n- [ ] Grant the seat');
    saveScan(db, { chats: [], asks: [{ ...a, steps: [step('Other')] }], answered: [] }, at(27, 11));
    expect(text(db, 'u1')).toBe('Can I get a seat?\n\n- [x] Found the FAQ link\n- [ ] Grant the seat');
  });

  test('drops empty steps and keeps the first 4', () => {
    expect(buildAskText('Q', [step(''), step('a\nb'), step('c'), step('d'), step('e'), step('f')])).toBe(
      'Q\n\n- [ ] a b\n- [ ] c\n- [ ] d\n- [ ] e',
    );
    expect(buildAskText(' Q ')).toBe('Q');
    expect(buildAskText(' Q ', [step('  ')])).toBe('Q');
    expect(buildAskText('', [step('a')])).toBe('- [ ] a');
  });

  test('rejects a malformed step and the prompt asks for steps', () => {
    const base = { ...ask('u1') };
    expect(Ask.safeParse({ ...base, steps: [{ text: 'a' }] }).success).toBe(false);
    expect(Ask.safeParse({ ...base, steps: [{ text: 1, done: false }] }).success).toBe(false);
    const desc = Ask.shape.steps.description ?? '';
    expect(desc).toContain('at most 4 steps');
    expect(desc).toContain('read-only');
    expect(desc).toContain('Sending the draft is not a step');
    const db = openDb(':memory:');
    expect(scanPrompt(db, { me: 'U1', domain: 'x.slack.com', channels: [] }, at(27, 9), at(27, 10))).toContain(
      'A hold or escalate ask gets at least one step that is not done; an answer ask gets no steps.',
    );
  });
});

describe('slack summary', () => {
  test('adds no task already tracked under another source', async () => {
    const db = openDb(':memory:');
    const now = at(28, 10);
    applyChanges(db, [
      {
        table: 'items',
        id: 'job1',
        profile: 'work',
        updated_at: now - 10 * DAY,
        fields: { title: 'Review the gateway PR', source: 'job', status: 'dismissed' },
      },
    ]);
    const answers: string[] = [];
    const r = await summarizeSlack(
      db,
      now,
      { me: 'U1', domain: 'x.slack.com', channels: [] },
      async (_p, _m, tools) => {
        const t = tools.find((x) => x.name === 'suggest_task');
        if (!t) throw new Error('suggest_task tool missing');
        for (const title of ['Review the gateway PR', 'Book the team offsite'])
          answers.push(
            (
              (await t.handler(
                {
                  title,
                  quote: 'q',
                  url: `https://x.slack.com/archives/C1/p${answers.length + 1}`,
                  from: 'Kim',
                  chat: '#ai',
                },
                {},
              )) as { content: { text: string }[] }
            ).content[0].text,
          );
        return 'summary';
      },
    );
    expect(answers).toEqual(['Already tracked: Review the gateway PR', 'added']);
    expect(r.added).toEqual(['Book the team offsite']);
    expect(db.prepare("SELECT title FROM items WHERE source = 'slack'").all()).toEqual([
      { title: 'Book the team offsite' },
    ]);
  });
});

describe('thread tasks', () => {
  const dm = (p: string) => `https://x.slack.com/archives/D9/p17000000000${p}`;
  const task = (db: ReturnType<typeof openDb>) =>
    db.prepare("SELECT id, status, source_url, group_name, solutions FROM items WHERE source = 'slack'").all() as {
      id: string;
      status: string;
      source_url: string;
      group_name: string;
      solutions: string | null;
    }[];
  const solution = (n: number) => ({ label: `Option ${n}`, draft: `Reply ${n}` });

  test('a scan, a waiting DM and a brief bullet of one thread give one open task', () => {
    const db = openDb(':memory:');
    const scanned = { ...ask(dm('00100')), chat: 'DM', draft: 'Reply 1', solutions: [1, 2, 3, 4].map(solution) };
    saveScan(db, { chats: [], asks: [scanned], answered: [] }, at(27, 10));
    saveScan(
      db,
      {
        chats: [{ id: 'D9', name: 'Kim', kind: 'dm', summary: 'Asks for the link.', waiting: true, url: dm('00300') }],
        asks: [],
        answered: [],
      },
      at(27, 11),
    );
    applyChanges(
      db,
      briefTaskChanges(db, `**Needs you**\n- [Send Kim the link](${dm('00400')}): Kim waits.`, at(27, 12)),
    );
    const rows = task(db);
    expect(rows.length).toBe(1);
    expect(rows[0]).toMatchObject({ status: 'open', source_url: dm('00100'), group_name: 'Direct messages' });
    expect(JSON.parse(rows[0]?.solutions ?? '[]')).toEqual([1, 2, 3].map(solution));
  });

  test('a waiting DM or a brief bullet alone opens the task, grouped by chat', () => {
    const db = openDb(':memory:');
    const channel = 'https://x.slack.com/archives/C1/p1700000000000100';
    applyChanges(db, [
      {
        table: 'chats',
        id: 'C1',
        profile: 'work',
        updated_at: 1,
        fields: { name: '#ai', kind: 'channel', url: channel },
      },
    ]);
    saveScan(
      db,
      {
        chats: [{ id: 'D9', name: 'Kim', kind: 'dm', summary: 'Asks for the link.', waiting: true, url: dm('00300') }],
        asks: [],
        answered: [],
      },
      at(27, 11),
    );
    const reply = 'https://x.slack.com/archives/C1/p1700000000000500?thread_ts=1700000000.000100';
    const text = `**Needs you**\n- [Review the plan](${reply}): Ola asks.\n\n**Decided**\n- [Ship it](${channel}): done.`;
    applyChanges(db, briefTaskChanges(db, text, at(27, 12)));
    applyChanges(db, briefTaskChanges(db, `**Needs you**\n- [Review it](${channel}): again.`, at(27, 13)));
    expect(task(db).map((r) => [r.status, r.group_name, r.source_url])).toEqual([
      ['open', 'Direct messages', dm('00300')],
      ['open', '#ai', reply],
    ]);
  });

  test('an answered thread closes its task and a dismissed one is not added again', () => {
    const db = openDb(':memory:');
    const first = { ...ask('https://x.slack.com/archives/C1/p1700000000000100'), draft: 'Sure' };
    const second = ask('https://x.slack.com/archives/C2/p1700000000000100');
    saveScan(db, { chats: [], asks: [first, second], answered: [] }, at(27, 10));
    expect(JSON.parse(task(db)[0]?.solutions ?? '[]')).toEqual([{ label: 'Reply', draft: 'Sure' }]);
    saveScan(db, { chats: [], asks: [], answered: [first.url] }, at(27, 11));
    db.prepare("UPDATE items SET status = 'dismissed' WHERE id = ?").run(askId(second.url));
    saveScan(db, { chats: [], asks: [second], answered: [] }, at(28, 10));
    applyChanges(db, briefTaskChanges(db, `**Needs you**\n- [Again](${second.url}): x.`, at(28, 11)));
    expect(task(db).map((r) => r.status)).toEqual(['done', 'dismissed']);
  });
});
