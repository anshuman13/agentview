import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as ntfy from '../../../shared/node/ntfy.js';
import { setObserveFile } from '../../../shared/node/ntfy.js';
import { openDb } from '../core/db.js';
import { flushHeld, heldPushes, pushOrHold, pushQueued } from './hold.js';
import { pushHours } from './slack.js';
import { askId, saveScan } from './slackSave.js';

const at = (d: number, h: number, m = 0) => new Date(2026, 9, d, h, m).getTime();

describe('pushQueued', () => {
  test('pushes an urgent ask found outside push hours at the next in-hours scan, and retries a failed push', async () => {
    const db = openDb(':memory:');
    const { urgent } = saveScan(
      db,
      {
        chats: [],
        asks: [{ url: 'u1', from: 'Kim', chat: '#ai', title: 'Answer Kim', quote: 'Now?', urgent: true }],
        answered: [],
      },
      at(27, 18),
    );
    const sent: string[] = [];
    let ok = false;
    const send = async (a: { id: string }) => {
      sent.push(a.id);
      return ok;
    };
    const scan = (t: number, found: typeof urgent) => pushQueued(db, 'k', found, pushHours({}, t), send);

    await scan(at(27, 18), urgent);
    expect(sent).toEqual([]);
    await scan(at(28, 8, 15), []);
    expect(sent).toEqual([askId('u1')]);
    await scan(at(28, 8, 30), []);
    expect(sent).toEqual([askId('u1'), askId('u1')]);
    ok = true;
    await scan(at(28, 8, 45), []);
    await scan(at(28, 9), []);
    expect(sent.length).toBe(3);
  });
});

describe('reviewed asks', () => {
  const realFetch = globalThis.fetch;
  let tmp = '';
  beforeEach(() => {
    tmp = mkdtempSync(path.join(os.tmpdir(), 'hold-test-'));
    writeFileSync(path.join(tmp, 'observe.json'), '{"ntfyServer":"https://ntfy.test"}');
    setObserveFile(path.join(tmp, 'observe.json'));
  });
  afterEach(() => {
    rmSync(tmp, { recursive: true });
    globalThis.fetch = realFetch;
    delete process.env.AGENTVIEW_NTFY;
  });

  test('the post-meeting push leaves out an ask I handled during the meeting', async () => {
    const db = openDb(':memory:');
    db.prepare(
      "INSERT INTO meetings (id, profile, version, updated_at, title, starts_at, ends_at, people) VALUES ('m', 'work', 1, 0, 'Sync', ?, ?, '[\"a\"]')",
    ).run(at(28, 10), at(28, 11));
    const item = db.prepare(
      "INSERT INTO items (id, profile, version, updated_at, title, status) VALUES (?, 'work', 1, 0, ?, 'suggested')",
    );
    item.run('a', 'Ask A');
    item.run('b', 'Ask B');
    const pushes: { title: string; body: string; actions?: string }[] = [];
    process.env.AGENTVIEW_NTFY = 'https://ntfy.test/t';
    globalThis.fetch = (async (_url: unknown, init: RequestInit) => {
      pushes.push({
        title: (init.headers as Record<string, string>).Title,
        body: String(init.body),
        actions: (init.headers as Record<string, string>).Actions,
      });
      return new Response('ok');
    }) as unknown as typeof fetch;
    await pushOrHold(
      db,
      'Ask A',
      '#ai',
      'q\n\nReply: yes',
      'https://x',
      'view, Open, https://x; http, Send reply, https://hub/slack/reply?id=a, method=POST, clear=true',
      at(28, 10, 10),
      'a',
    );
    await pushOrHold(db, 'Ask B', '#ai', 'q', '', '', at(28, 10, 20), 'b');
    await pushOrHold(db, 'Ask U', '#ai', 'now', '', '', at(28, 10, 30), 'u', true);
    expect(pushes.map((p) => p.title)).toEqual(['Ask U']);
    db.prepare("UPDATE items SET status = 'done' WHERE id = 'b'").run();
    await flushHeld(db, at(28, 11, 1));
    expect(pushes.slice(1)).toEqual([
      {
        title: 'Ask A',
        body: '#ai\nq\n\nReply: yes',
        actions: 'view, Open, https://x; http, Send reply, https://hub/slack/reply?id=a, method=POST, clear=true',
      },
    ]);
    expect(heldPushes(db)).toEqual([]);
  });

  test('more than three held asks fold into one push after the meeting', async () => {
    const db = openDb(':memory:');
    db.prepare(
      "INSERT INTO meetings (id, profile, version, updated_at, title, starts_at, ends_at, people) VALUES ('m', 'work', 1, 0, 'Sync', ?, ?, '[\"a\"]')",
    ).run(at(28, 10), at(28, 11));
    for (const n of [1, 2, 3, 4]) await pushOrHold(db, `Ask ${n}`, '#ai', 'q', '', '', at(28, 10, n), undefined);
    const pushes: { title: string; body: string }[] = [];
    process.env.AGENTVIEW_NTFY = 'https://ntfy.test/t';
    globalThis.fetch = (async (_url: unknown, init: RequestInit) => {
      pushes.push({ title: (init.headers as Record<string, string>).Title, body: String(init.body) });
      return new Response('ok');
    }) as unknown as typeof fetch;
    await flushHeld(db, at(28, 11, 1));
    expect(pushes).toEqual([
      { title: '4 urgent while you were in Sync', body: '- Ask 1 (#ai)\n- Ask 2 (#ai)\n- Ask 3 (#ai)\n- Ask 4 (#ai)' },
    ]);
    expect(heldPushes(db)).toEqual([]);
  });
});

test('an ask keeps its task as target after the meeting, also one held by an older version', async () => {
  const push = spyOn(ntfy, 'pushNtfy').mockImplementation(async () => true);
  const sent = () => push.mock.calls.splice(0).map((c) => [c[0], c[5]]);
  const task = (id: string) => ({ kind: 'needs', target: { type: 'task', id, profile: 'work' } }) as const;
  try {
    const db = openDb(':memory:');
    db.prepare(
      "INSERT INTO meetings (id, profile, version, updated_at, title, starts_at, ends_at, people) VALUES ('m', 'work', 1, 0, 'Sync', ?, ?, '[\"a\"]')",
    ).run(at(28, 10), at(28, 11));
    const item = db.prepare(
      "INSERT INTO items (id, profile, version, updated_at, title, status) VALUES (?, 'work', 1, 0, ?, 'open')",
    );
    for (const id of ['a', 'b', 'c', 'd']) item.run(id, id);
    const old = [
      { title: 'Old', chat: '#ai', meeting: 'Sync', id: 'a' },
      { title: 'Older', chat: '#ai', meeting: 'Sync' },
    ];
    db.prepare("INSERT INTO meta (key, value) VALUES ('held:pushes', ?)").run(JSON.stringify(old));
    await pushOrHold(db, 'New', '#ai', 'q', '', '', at(28, 10, 5), 'b');
    await pushOrHold(db, 'Urgent', '#ai', 'q', '', '', at(28, 10, 5), 'c', true);
    expect(sent()).toEqual([['Urgent', task('c')]]);
    await flushHeld(db, at(28, 11, 1));
    const tasks = { kind: 'needs', target: { type: 'view', id: 'tasks' } } as const;
    expect(sent()).toEqual([
      ['Old', task('a')],
      ['Older', tasks],
      ['New', task('b')],
    ]);
    for (const id of ['a', 'b', 'c', 'd']) await pushOrHold(db, id, '#ai', 'q', '', '', at(28, 10, 5), id);
    await flushHeld(db, at(28, 11, 1));
    expect(sent()).toEqual([['4 urgent while you were in Sync', tasks]]);
  } finally {
    push.mockRestore();
  }
});
