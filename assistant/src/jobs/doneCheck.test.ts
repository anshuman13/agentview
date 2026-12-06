import { expect, test } from 'bun:test';
import { openDb } from '../core/db.js';
import { closeChange } from '../core/autoClose.js';
import { applyChanges } from '../core/sync.js';
import { notDonePatch } from '../../../shared/build/autoDone.js';
import { DAY, HOUR } from '../../../shared/time.js';
import {
  checkPrompt,
  closeShipped,
  doneCheck,
  doneCheckScan,
  doneCheckTries,
  markChecked,
  pickTasks,
  rejectedOf,
  runDoneChecks,
  type CheckTask,
  type Verdict,
} from './doneCheck.js';
import { scanRoutes } from '../routes/scan.js';
import { Reply } from '../routes/http.js';

const NOW = new Date(2026, 11, 2, 9, 30).getTime();
const OLD = NOW - 3 * DAY;
type Db = ReturnType<typeof openDb>;
const item = (db: Db, id: string, fields: Record<string, unknown>, at = OLD, profile: 'work' | 'personal' = 'work') =>
  applyChanges(db, [
    { table: 'items', id, profile, updated_at: at, fields: { title: id, status: 'open', source: 'slack', ...fields } },
  ]);
const get = (db: Db, id: string) =>
  db.prepare('SELECT status, text, tags FROM items WHERE id = ?').get(id) as {
    status: string;
    text: string | null;
    tags: string | null;
  };

test('picks open and suggested tasks untouched for a day, leaving calendar, points, closed and other profiles', () => {
  const db = openDb(':memory:');
  item(db, 'open', {});
  item(db, 'suggested', { status: 'suggested', source: 'gmail' });
  item(db, 'hand', { source: null });
  item(db, 'done', { status: 'done' });
  item(db, 'dismissed', { status: 'dismissed' });
  item(db, 'cal', { source: 'calendar' });
  item(db, 'points', { source: 'points' });
  item(db, 'fresh', {}, NOW - HOUR);
  item(db, 'edited', {});
  applyChanges(db, [
    { table: 'items', id: 'edited', profile: 'work', updated_at: NOW - 60_000, fields: { title: 'renamed' } },
  ]);
  item(db, 'other', {}, OLD, 'personal');
  expect(
    pickTasks(db, 'work', NOW)
      .map((t) => t.id)
      .sort(),
  ).toEqual(['hand', 'open', 'suggested']);
});

test('picks a task touched yesterday at the morning check, not one touched after midnight', () => {
  const db = openDb(':memory:');
  item(db, 'yesterday', {}, new Date(2026, 11, 1, 10, 0).getTime());
  item(db, 'today', {}, new Date(2026, 11, 2, 0, 30).getTime());
  expect(pickTasks(db, 'work', new Date(2026, 11, 2, 9, 0).getTime()).map((t) => t.id)).toEqual(['yesterday']);
});

test('a rollover move does not count as touching a task', () => {
  const db = openDb(':memory:');
  item(db, 'rolled', { at: OLD });
  applyChanges(db, [
    {
      table: 'items',
      id: 'rolled',
      profile: 'work',
      updated_at: NOW - 60_000,
      fields: { at: NOW, rolls: 1, rolled_from: OLD },
    },
  ]);
  expect(pickTasks(db, 'work', NOW).map((t) => t.id)).toEqual(['rolled']);
});

test('a task the rollover sent back to review is picked, one the user then edited is not', () => {
  const db = openDb(':memory:');
  for (const id of ['demoted', 'edited']) {
    item(db, id, { at: OLD });
    applyChanges(db, [
      {
        table: 'items',
        id,
        profile: 'work',
        updated_at: NOW - 3_600_000,
        fields: { at: NOW, rolls: 3, rolled_from: OLD, status: 'suggested' },
      },
    ]);
  }
  applyChanges(db, [
    { table: 'items', id: 'edited', profile: 'work', updated_at: NOW - 3_600_000, fields: { title: 'renamed' } },
  ]);
  expect(pickTasks(db, 'work', NOW).map((t) => t.id)).toEqual(['demoted']);
});

test('leaves a task the user reopened after the check closed it for 14 days', () => {
  const db = openDb(':memory:');
  item(db, 'kept', { tags: 'work' }, NOW - 20 * DAY);
  applyChanges(db, [
    {
      table: 'items',
      id: 'kept',
      profile: 'work',
      updated_at: NOW - 10 * DAY,
      fields: { status: 'open', tags: 'work keep-open' },
    },
  ]);
  item(db, 'expired', {}, NOW - 20 * DAY);
  applyChanges(db, [
    {
      table: 'items',
      id: 'expired',
      profile: 'work',
      updated_at: NOW - 15 * DAY,
      fields: { status: 'open', tags: 'keep-open' },
    },
  ]);
  expect(pickTasks(db, 'work', NOW).map((t) => t.id)).toEqual(['expired']);
  const [task] = pickTasks(db, 'work', NOW);
  applyChanges(db, [closeChange(task, 'Sent.', 'https://x/1', NOW)]);
  expect(get(db, 'expired').tags).toBe('auto-done');
});

test('marks a closed meeting action nobody took as was-unassigned', () => {
  const c = closeChange(
    { id: 'a', profile: 'work', status: 'unassigned', text: null, tags: null, field_times: null },
    'Done.',
    'https://x/1',
    NOW,
  );
  expect(c.fields).toMatchObject({ status: 'dismissed', tags: 'auto-done was-unassigned' });
  expect(
    closeChange(
      { id: 'b', profile: 'work', status: 'suggested', text: null, tags: null, field_times: null },
      'Done.',
      '',
      NOW,
    ).fields.tags,
  ).toBe('auto-done');
});

test('sends unchecked tasks first, then the oldest check, at most the cap', () => {
  const db = openDb(':memory:');
  for (const id of ['a', 'b', 'c', 'd']) item(db, id, {});
  markChecked(db, ['a'], NOW - 2 * DAY);
  markChecked(db, ['b'], NOW - 3 * DAY);
  markChecked(db, ['c'], NOW - DAY);
  expect(pickTasks(db, 'work', NOW, 3).map((t) => t.id)).toEqual(['d', 'b', 'a']);
});

test('closes a task whose source or text holds a shipped PR URL, with no model call', async () => {
  const db = openDb(':memory:');
  db.prepare('INSERT INTO shipped_prs (profile, id, title, repo, url, at) VALUES (?, ?, ?, ?, ?, ?)').run(
    'work',
    'p1',
    'Add the gateway',
    'org/api',
    'https://github.com/org/api/pull/41',
    NOW - DAY,
  );
  item(db, 'by-url', { source_url: 'https://github.com/org/api/pull/41', tags: 'review' });
  item(db, 'by-text', { status: 'suggested', text: 'Look at https://github.com/org/api/pull/41 today' });
  item(db, 'longer', { text: 'https://github.com/org/api/pull/412' });
  item(db, 'other-profile', { source_url: 'https://github.com/org/api/pull/41' }, OLD, 'personal');
  const rest = await closeShipped(
    db,
    [...pickTasks(db, 'work', NOW), ...pickTasks(db, 'personal', NOW)],
    NOW,
    async () => ({ state: 'OPEN', title: 'x' }),
  );
  expect(rest.map((t) => t.id).sort()).toEqual(['longer', 'other-profile']);
  expect(get(db, 'by-url')).toEqual({
    status: 'done',
    text: 'Closed by the done check: PR merged: Add the gateway https://github.com/org/api/pull/41',
    tags: 'review auto-done',
  });
  expect(get(db, 'by-text')).toEqual({
    status: 'dismissed',
    text: 'Look at https://github.com/org/api/pull/41 today\n\nClosed by the done check: PR merged: Add the gateway https://github.com/org/api/pull/41',
    tags: 'auto-done',
  });
  expect(pickTasks(db, 'work', NOW).map((t) => t.id)).toEqual(['longer']);
});

test('closes a task whose PR gh reports merged, leaving open PRs and failing calls for the model', async () => {
  const db = openDb(':memory:');
  item(db, 'merged', { source_url: 'https://github.com/org/api/pull/7' });
  item(db, 'merged-text', { text: 'See https://github.com/org/api/pull/7 and https://github.com/org/web/pull/2' });
  item(db, 'open', { text: 'review https://github.com/org/web/pull/3' });
  item(db, 'failing', { source_url: 'https://github.com/org/web/pull/9' });
  item(db, 'plain', {});
  const calls: string[] = [];
  const states: Record<string, { state: string; title: string }> = {
    'https://github.com/org/api/pull/7': { state: 'MERGED', title: 'Fix the importer' },
    'https://github.com/org/web/pull/3': { state: 'OPEN', title: 'Draft' },
  };
  const rest = await closeShipped(db, pickTasks(db, 'work', NOW), NOW, async (url) => {
    calls.push(url);
    if (!states[url]) throw new Error('gh failed');
    return states[url];
  });
  expect(rest.map((t) => t.id).sort()).toEqual(['failing', 'open', 'plain']);
  expect(calls.sort()).toEqual([
    'https://github.com/org/api/pull/7',
    'https://github.com/org/web/pull/3',
    'https://github.com/org/web/pull/9',
  ]);
  expect(get(db, 'merged')).toEqual({
    status: 'done',
    text: 'Closed by the done check: PR merged: Fix the importer https://github.com/org/api/pull/7',
    tags: 'auto-done',
  });
  expect(get(db, 'merged-text').status).toBe('done');
  expect(get(db, 'open').status).toBe('open');
});

type Tools = { name: string; handler: (a: unknown, extra: unknown) => Promise<unknown> }[];
const saveTool = (tools: unknown) => {
  const save = (tools as Tools).find((x) => x.name === 'save_checks');
  if (!save) throw new Error('no save_checks tool');
  return save;
};
const stub =
  (checks: Verdict[], calls: { prompt: string; names: string[] }[] = [], results = checks.map((c) => c.url ?? '')) =>
  async (prompt: string, tools: unknown, _done: unknown, _profile: unknown, onResult: (text: string) => void) => {
    const t = tools as Tools;
    calls.push({ prompt, names: t.map((x) => x.name) });
    for (const r of results)
      onResult(JSON.stringify([{ type: 'tool_result', content: [{ type: 'text', text: `found ${r}` }] }]));
    await saveTool(t).handler({ checks }, {});
  };
const scanOf = (db: Db, p: string) =>
  JSON.parse(
    (db.prepare(`SELECT value FROM meta WHERE key = 'scan:donecheck:${p}'`).get() as { value: string }).value,
  ) as { counts?: Record<string, number>; error?: string };
const seen = (db: Db) =>
  JSON.parse(
    (db.prepare("SELECT value FROM meta WHERE key = 'donecheck:seen'").get() as { value: string }).value,
  ) as Record<string, number>;

test('a done verdict with a URL closes open tasks as done and suggested ones as dismissed', async () => {
  const db = openDb(':memory:');
  item(db, 'open', { title: 'Reply to Kim' });
  item(db, 'sugg', { status: 'suggested', text: 'from mail' });
  const calls: { prompt: string; names: string[] }[] = [];
  const r = await doneCheck(
    db,
    'work',
    NOW,
    stub(
      [
        { id: 'open', verdict: 'done', url: 'https://x.slack.com/archives/C1/p1', reason: 'I replied in the thread' },
        { id: 'sugg', verdict: 'done', url: 'https://mail.google.com/mail/u/0/#all/abc', reason: 'Sent the file' },
      ],
      calls,
    ),
  );
  expect(r).toEqual({ checked: 2, closed: 2, saved: 2, unsaved: 0, rejected: 0 });
  expect(calls[0].names).toEqual(['save_checks', 'task_context']);
  expect(calls[0].prompt).toContain('- open [slack] Reply to Kim');
  expect(get(db, 'open')).toEqual({
    status: 'done',
    text: 'Closed by the done check: I replied in the thread https://x.slack.com/archives/C1/p1',
    tags: 'auto-done',
  });
  expect(get(db, 'sugg')).toEqual({
    status: 'dismissed',
    text: 'from mail\n\nClosed by the done check: Sent the file https://mail.google.com/mail/u/0/#all/abc',
    tags: 'auto-done',
  });
});

test('unsure and open change nothing but the checked time, done without a URL keeps its old one', async () => {
  const db = openDb(':memory:');
  for (const id of ['nourl', 'unsure', 'open']) item(db, id, {});
  await doneCheck(
    db,
    'work',
    NOW,
    stub([
      { id: 'nourl', verdict: 'done', reason: 'probably' },
      { id: 'unsure', verdict: 'unsure', url: 'https://example.com' },
      { id: 'open', verdict: 'open' },
    ]),
  );
  for (const id of ['unsure', 'open']) expect(get(db, id)).toEqual({ status: 'open', text: null, tags: null });
  expect(get(db, 'nourl')).toEqual({ status: 'open', text: 'Maybe done: probably', tags: 'maybe-done' });
  expect(seen(db)).toEqual({ unsure: NOW, open: NOW });
});

test("a done verdict closes only with a URL a tool result showed exactly, the task's own link included", async () => {
  const db = openDb(':memory:');
  item(db, 'made-up', {});
  item(db, 'prefix', {});
  item(db, 'seen', {});
  item(db, 'own-slack', { source_url: 'https://x.slack.com/archives/C1/p9' });
  item(db, 'own-gmail', { source: 'gmail', source_url: 'https://mail.google.com/mail/u/0/#all/t1' });
  item(db, 'own-linear', { source: 'linear', source_url: 'https://linear.app/x/issue/AIE-7' });
  item(db, 'own-shown', { source: 'linear', source_url: 'https://linear.app/x/issue/AIE-8' });
  item(db, 'action', { source: 'action', source_url: 'https://docs.google.com/document/d/notes' });
  const r = await doneCheck(
    db,
    'work',
    NOW,
    stub(
      [
        { id: 'made-up', verdict: 'done', url: 'https://x.slack.com/archives/C1/p404', reason: 'replied' },
        { id: 'prefix', verdict: 'done', url: 'https://github.com/org/web/pull/1', reason: 'merged' },
        { id: 'seen', verdict: 'done', url: 'https://linear.app/x/issue/AIE-1.', reason: 'issue closed' },
        { id: 'own-slack', verdict: 'done', url: 'https://x.slack.com/archives/C1/p9', reason: 'answered' },
        { id: 'own-gmail', verdict: 'done', url: 'https://mail.google.com/mail/u/0/#all/t1', reason: 'sent' },
        { id: 'own-linear', verdict: 'done', url: 'https://linear.app/x/issue/AIE-7', reason: 'closed' },
        { id: 'own-shown', verdict: 'done', url: 'https://linear.app/x/issue/AIE-8', reason: 'closed' },
        {
          id: 'action',
          verdict: 'done',
          url: 'https://docs.google.com/document/d/notes',
          reason: 'finished the message',
        },
      ],
      [],
      [
        'https://linear.app/x/issue/AIE-1).',
        'https://github.com/org/web/pull/12',
        'https://linear.app/x/issue/AIE-8',
        'https://docs.google.com/document/d/notes',
      ],
    ),
  );
  expect(r).toEqual({ checked: 8, closed: 2, saved: 8, unsaved: 0, rejected: 6 });
  for (const id of ['made-up', 'prefix', 'own-slack', 'own-gmail', 'own-linear', 'action'])
    expect(get(db, id)).toMatchObject({ status: 'open', tags: 'maybe-done' });
  expect(get(db, 'seen').status).toBe('done');
  expect(get(db, 'own-shown').status).toBe('done');
  expect(seen(db)['made-up']).toBeUndefined();
});

test('a rejected done verdict is counted and logged, keeps its old checked time and is picked first next time', async () => {
  const db = openDb(':memory:');
  for (const id of ['rejected', 'open', 'later']) item(db, id, {});
  markChecked(db, ['rejected'], NOW - 2 * DAY);
  markChecked(db, ['later'], NOW - DAY);
  const logged: string[] = [];
  const log = console.error;
  console.error = (...a: unknown[]) => logged.push(a.join(' '));
  const r = await doneCheck(
    db,
    'work',
    NOW,
    stub(
      [
        { id: 'rejected', verdict: 'done', url: 'https://x.slack.com/archives/C1/p404', reason: 'replied' },
        { id: 'open', verdict: 'open' },
        { id: 'later', verdict: 'unsure' },
      ],
      [],
      [],
    ),
  ).finally(() => (console.error = log));
  expect(r).toEqual({ checked: 3, closed: 0, saved: 3, unsaved: 0, rejected: 1 });
  expect(logged).toEqual(['donecheck rejected rejected: https://x.slack.com/archives/C1/p404 (replied)']);
  expect(get(db, 'rejected')).toEqual({
    status: 'open',
    text: 'Maybe done: replied https://x.slack.com/archives/C1/p404',
    tags: 'maybe-done',
  });
  expect(pickTasks(db, 'work', NOW + 60_000).map((t) => t.id)).toEqual(['rejected', 'open', 'later']);
  expect(seen(db)).toEqual({ rejected: NOW - 2 * DAY, open: NOW, later: NOW });
  expect(pickTasks(db, 'work', NOW + DAY).map((t) => t.id)).toEqual(['rejected', 'open', 'later']);
  expect(rejectedOf(db, 'work')).toEqual({
    rejected: { url: 'https://x.slack.com/archives/C1/p404', reason: 'replied', at: NOW, count: 1 },
  });
  expect(rejectedOf(db, 'personal')).toEqual({});
  await doneCheck(db, 'work', NOW + DAY, stub([{ id: 'rejected', verdict: 'open' }], [], []));
  expect(rejectedOf(db, 'work')).toEqual({});
  expect(get(db, 'rejected')).toEqual({ status: 'open', text: '', tags: '' });
  expect(pickTasks(db, 'work', NOW + DAY + 60_000).map((t) => t.id)).toContain('rejected');
});

test('a second rejection replaces the Maybe done line and keeps the task text', async () => {
  const db = openDb(':memory:');
  item(db, 'notes', { text: 'Call Ola', tags: 'work' });
  const log = console.error;
  console.error = () => {
    // The rejections this test causes are expected, so their log is silenced.
  };
  try {
    await doneCheck(
      db,
      'work',
      NOW,
      stub([{ id: 'notes', verdict: 'done', url: 'https://x.slack.com/archives/C1/p1', reason: 'called' }], [], []),
    );
    await doneCheck(
      db,
      'work',
      NOW + DAY,
      stub(
        [{ id: 'notes', verdict: 'done', url: 'https://x.slack.com/archives/C1/p2', reason: 'called back' }],
        [],
        [],
      ),
    );
  } finally {
    console.error = log;
  }
  expect(get(db, 'notes')).toEqual({
    status: 'open',
    text: 'Call Ola\n\nMaybe done: called back https://x.slack.com/archives/C1/p2',
    tags: 'work maybe-done',
  });
});

test('a task rejected three passes in a row is marked checked, and another verdict resets the count', async () => {
  const db = openDb(':memory:');
  item(db, 'stuck', {});
  const reject = [
    { id: 'stuck', verdict: 'done' as const, url: 'https://x.slack.com/archives/C1/p404', reason: 'replied' },
  ];
  const log = console.error;
  console.error = () => {
    // The rejections this test causes are expected, so their log is silenced.
  };
  try {
    await doneCheck(db, 'work', NOW, stub(reject, [], []));
    await doneCheck(db, 'work', NOW + DAY, stub(reject, [], []));
    expect(seen(db).stuck).toBeUndefined();
    expect(rejectedOf(db, 'work').stuck.count).toBe(2);
    await doneCheck(db, 'work', NOW + 2 * DAY, stub(reject, [], []));
    expect(rejectedOf(db, 'work').stuck.count).toBe(3);
    expect(seen(db).stuck).toBe(NOW + 2 * DAY);
    await doneCheck(db, 'work', NOW + 3 * DAY, stub([{ id: 'stuck', verdict: 'unsure' }], [], []));
    expect(rejectedOf(db, 'work')).toEqual({});
    await doneCheck(db, 'work', NOW + 4 * DAY, stub(reject, [], []));
    expect(rejectedOf(db, 'work').stuck.count).toBe(1);
    expect(seen(db).stuck).toBe(NOW + 3 * DAY);
  } finally {
    console.error = log;
  }
});

test('Not done drops the rejected entry, and the kept-open task is not picked or tagged again', async () => {
  const db = openDb(':memory:');
  item(db, 'said', { text: 'Call Ola', tags: 'work' });
  item(db, 'other', {});
  const reject = (id: string) => [
    { id, verdict: 'done' as const, url: 'https://x.slack.com/archives/C1/p404', reason: 'replied' },
  ];
  const log = console.error;
  console.error = () => {
    // The rejections this test causes are expected, so their log is silenced.
  };
  try {
    await doneCheck(db, 'work', NOW, stub([...reject('said'), { id: 'other', verdict: 'open' }], [], []));
    expect(get(db, 'said').tags).toBe('work maybe-done');
    const row = get(db, 'said');
    applyChanges(db, [
      { table: 'items', id: 'said', profile: 'work', updated_at: NOW + HOUR, fields: notDonePatch(row.tags, row.text) },
    ]);
    expect(pickTasks(db, 'work', NOW + DAY).map((t) => t.id)).not.toContain('said');
    await doneCheck(db, 'work', NOW + DAY, stub(reject('other'), [], []));
    expect(Object.keys(rejectedOf(db, 'work'))).toEqual(['other']);
    expect(get(db, 'said')).toEqual({ status: 'open', text: 'Call Ola', tags: 'work keep-open' });
  } finally {
    console.error = log;
  }
});

test("a meeting action closes with a later meeting's event link from task_context", async () => {
  const db = openDb(':memory:');
  item(db, 'act', {
    title: 'Send pricing deck to Acme',
    source: 'action',
    source_url: 'https://docs.google.com/document/d/notes',
  });
  const r = await doneCheck(
    db,
    'work',
    NOW,
    stub(
      [
        {
          id: 'act',
          verdict: 'done',
          url: 'https://calendar.google.com/event?eid=later',
          reason: 'reported sent in the next sync',
        },
      ],
      [],
      ['Later meeting: Pricing deck sent to Acme (Acme sync, see https://calendar.google.com/event?eid=later)'],
    ),
  );
  expect(r.closed).toBe(1);
  expect(get(db, 'act').status).toBe('done');
});

test('an unassigned action from the last 30 days closes to dismissed with a later meeting decision, an older one is not picked', async () => {
  const db = openDb(':memory:');
  item(db, 'unassigned', { title: 'Create the Slack channel for prompts', source: 'action', status: 'unassigned' });
  item(db, 'stale', { source: 'action', status: 'unassigned' }, NOW - 31 * DAY);
  expect(pickTasks(db, 'work', NOW).map((t) => t.id)).toEqual(['unassigned']);
  const r = await doneCheck(
    db,
    'work',
    NOW,
    stub(
      [
        {
          id: 'unassigned',
          verdict: 'done',
          url: 'https://calendar.google.com/event?eid=later',
          reason: 'channel made, per the next sync',
        },
      ],
      [],
      ['Later meeting: Slack channel for prompts created (see https://calendar.google.com/event?eid=later)'],
    ),
  );
  expect(r.closed).toBe(1);
  expect(get(db, 'unassigned')).toMatchObject({ status: 'dismissed', tags: 'auto-done was-unassigned' });
  expect(get(db, 'stale').status).toBe('unassigned');
});

test('a Slack permalink closes when an escaped tool result showed that message, with or without its thread query', async () => {
  const db = openDb(':memory:');
  for (const id of ['bare', 'query', 'parent']) item(db, id, {});
  const reply = 'https://x.slack.com/archives/C1/p1796209452406059';
  const r = await doneCheck(
    db,
    'work',
    NOW,
    stub(
      [
        { id: 'bare', verdict: 'done', url: reply, reason: 'I enabled it' },
        { id: 'query', verdict: 'done', url: `${reply}?thread_ts=1796202550.837169&cid=C1`, reason: 'I enabled it' },
        {
          id: 'parent',
          verdict: 'done',
          url: 'https://x.slack.com/archives/C1/p1796202550837169?thread_ts=1796202550.837169&cid=C1',
          reason: 'I enabled it',
        },
      ],
      [],
      [
        `Permalink: [link](${reply.replaceAll('/', '\\\\/')}?thread_ts=1796202550.837169&cid=C1)\\nMessage TS: 1796202550.837169`,
      ],
    ),
  );
  expect(r.closed).toBe(2);
  expect(get(db, 'bare').status).toBe('done');
  expect(get(db, 'query').status).toBe('done');
  expect(get(db, 'parent').status).toBe('open');
});

test('a Gmail thread link closes when a tool result named its thread id', async () => {
  const db = openDb(':memory:');
  item(db, 'sent', {});
  item(db, 'unseen', {});
  item(db, 'part', {});
  const r = await doneCheck(
    db,
    'work',
    NOW,
    stub(
      [
        { id: 'sent', verdict: 'done', url: 'https://mail.google.com/mail/u/0/#all/19abc', reason: 'sent the deck' },
        { id: 'unseen', verdict: 'done', url: 'https://mail.google.com/mail/u/0/#all/19zzz', reason: 'replied' },
        { id: 'part', verdict: 'done', url: 'https://mail.google.com/mail/u/0/#all/19ab', reason: 'replied' },
      ],
      [],
      ['{"threadId":"19abc","subject":"Deck"}'],
    ),
  );
  expect(r.closed).toBe(1);
  expect(get(db, 'sent').status).toBe('done');
  for (const id of ['unseen', 'part']) expect(get(db, id).status).toBe('open');
});

test('shipped PR tasks close with no model call', async () => {
  const db = openDb(':memory:');
  db.prepare('INSERT INTO shipped_prs (profile, id, title, repo, url, at) VALUES (?, ?, ?, ?, ?, ?)').run(
    'work',
    'p1',
    'Add the gateway',
    'org/api',
    'https://github.com/org/api/pull/41',
    NOW - DAY,
  );
  item(db, 'pr', { source_url: 'https://github.com/org/api/pull/41' });
  const calls: { prompt: string; names: string[] }[] = [];
  expect(await doneCheck(db, 'work', NOW, stub([], calls))).toEqual({ checked: 1, closed: 1, saved: 0, unsaved: 0 });
  expect(calls).toEqual([]);
});

test('fails when the model never saves, but still gives every sent task its checked time', async () => {
  const db = openDb(':memory:');
  for (let i = 0; i < 25; i++) item(db, `t${i}`, {});
  let err = '';
  await doneCheck(db, 'work', NOW, async () => {
    // A model that never calls save_checks.
  }).catch((e: Error) => (err = e.message));
  expect(err).toBe('Haiku did not save the done check');
  expect(Object.keys(seen(db)).length).toBe(25);
  item(db, 'new', {});
  expect(pickTasks(db, 'work', NOW + DAY, 1).map((t) => t.id)).toEqual(['new']);
});

test('saves in batches merged by id and keeps what came in when the pass ends without a final save', async () => {
  const db = openDb(':memory:');
  for (let i = 0; i < 25; i++) item(db, `t${i}`, {});
  const answers: string[] = [];
  const model = async (
    _p: string,
    tools: unknown,
    done: () => boolean,
    _profile: unknown,
    onResult: (text: string) => void,
  ) => {
    const save = saveTool(tools);
    onResult('found https://x.slack.com/archives/C1/p1');
    const batch = (from: number, to: number, verdict: Verdict['verdict']) =>
      Array.from({ length: to - from }, (_, i) => ({
        id: `t${from + i}`,
        verdict,
        url: 'https://x.slack.com/archives/C1/p1',
        reason: 'replied',
      }));
    const r1 = (await save.handler(
      { checks: [...batch(0, 5, 'open'), { id: 'stray', verdict: 'done', url: 'https://x.slack.com/archives/C1/p1' }] },
      {},
    )) as { content: { text: string }[] };
    const r2 = (await save.handler({ checks: [...batch(0, 2, 'done'), ...batch(5, 10, 'open')] }, {})) as {
      content: { text: string }[];
    };
    answers.push(r1.content[0].text, r2.content[0].text);
    expect(done()).toBe(false);
  };
  const r = await doneCheck(db, 'work', NOW, model);
  expect(answers).toEqual(['saved, 20 tasks left', 'saved, 15 tasks left']);
  expect(r).toEqual({ checked: 25, closed: 2, saved: 10, unsaved: 15, rejected: 0 });
  expect(get(db, 't0').status).toBe('done');
  expect(get(db, 't2').status).toBe('open');
  expect(Object.keys(seen(db)).length).toBe(25);
});

test('a pass that throws saves what came in and rethrows', async () => {
  const db = openDb(':memory:');
  item(db, 'a', {});
  item(db, 'b', {});
  let err = '';
  await doneCheck(db, 'work', NOW, async (_p, tools, _d, _pr, onResult) => {
    onResult('https://x.slack.com/archives/C1/p1');
    await saveTool(tools).handler(
      { checks: [{ id: 'a', verdict: 'done', url: 'https://x.slack.com/archives/C1/p1', reason: 'done' }] },
      {},
    );
    throw new Error('max turns');
  }).catch((e: Error) => (err = e.message));
  expect(err).toBe('max turns');
  expect(get(db, 'a').status).toBe('done');
  expect(seen(db)).toEqual({ a: NOW, b: NOW });
});

test('runs once per profile on a weekday from 07:00, skips paused profiles and records scan:donecheck:<profile>', async () => {
  const db = openDb(':memory:');
  item(db, 'a', {});
  item(db, 'b', {}, OLD, 'personal');
  const calls: { prompt: string; names: string[] }[] = [];
  const model = stub([{ id: 'a', verdict: 'open' }], calls);
  const notPaused = async () => false;
  expect(await runDoneChecks(db, new Date(2026, 11, 2, 6, 59).getTime(), model, notPaused)).toEqual([]);
  expect(await runDoneChecks(db, NOW, model, async (_db, p) => p === 'personal')).toEqual(['work']);
  expect(await runDoneChecks(db, NOW + 60_000, model, notPaused)).toEqual(['personal']);
  expect(await runDoneChecks(db, NOW + 120_000, model, notPaused)).toEqual([]);
  expect(calls.length).toBe(2);
  expect(scanOf(db, 'work').counts).toEqual({ checked: 1, closed: 0, saved: 1, unsaved: 0, rejected: 0 });
  expect(scanOf(db, 'personal').error).toBe('Haiku did not save the done check');
  expect(await runDoneChecks(db, NOW + DAY, model, notPaused)).toEqual(['work', 'personal']);
});

test('personal runs on a Saturday at 10:00, work does not', async () => {
  const db = openDb(':memory:');
  const model = stub([], []);
  const notPaused = async () => false;
  expect(await runDoneChecks(db, new Date(2026, 11, 5, 6, 59).getTime(), model, notPaused)).toEqual([]);
  expect(await runDoneChecks(db, new Date(2026, 11, 5, 10).getTime(), model, notPaused)).toEqual(['personal']);
});

test('a failed run is recorded and not retried within the hour', async () => {
  const db = openDb(':memory:');
  item(db, 'a', {});
  let runs = 0;
  const fail = async () => {
    runs++;
  };
  await runDoneChecks(db, NOW, fail, async (_db, p) => p === 'personal');
  await runDoneChecks(db, NOW + 60_000, fail, async (_db, p) => p === 'personal');
  expect(runs).toBe(1);
  expect(scanOf(db, 'work').error).toBe('Haiku did not save the done check');
});

test('a failed run is retried once, at least an hour later', async () => {
  const db = openDb(':memory:');
  item(db, 'a', {});
  let runs = 0;
  const fail = async () => {
    runs++;
  };
  const ok = stub([{ id: 'a', verdict: 'open' }]);
  const onlyWork = async (_db: unknown, p: string) => p === 'personal';
  expect(await runDoneChecks(db, NOW, fail, onlyWork)).toEqual(['work']);
  expect(await runDoneChecks(db, NOW + 59 * 60_000, fail, onlyWork)).toEqual([]);
  expect(await runDoneChecks(db, NOW + 60 * 60_000, ok, onlyWork)).toEqual(['work']);
  expect(scanOf(db, 'work').counts?.saved).toBe(1);
  expect(await runDoneChecks(db, NOW + 3 * 60 * 60_000, fail, onlyWork)).toEqual([]);
  expect(runs).toBe(1);
});

test('a pass cut off by a hub restart counts as failed at its start and is retried an hour later', async () => {
  const db = openDb(':memory:');
  item(db, 'a', {});
  const key = 'donecheck:work:2026-12-02';
  const onlyWork = async (_db: unknown, p: string) => p === 'personal';
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run(key, JSON.stringify({ tries: 1, started: NOW }));
  expect(doneCheckTries(JSON.stringify({ tries: 1, started: NOW }), NOW + 10 * 60_000, NOW - HOUR)).toEqual({
    tries: 1,
    started: NOW,
  });
  expect(doneCheckTries(JSON.stringify({ tries: 1, started: NOW }), NOW + 31 * 60_000, NOW - HOUR)).toEqual({
    tries: 1,
    started: NOW,
    failed: NOW,
  });
  expect(doneCheckTries(JSON.stringify({ tries: 1, started: NOW }), NOW + 60_000, NOW + 30_000)?.failed).toBe(NOW);
  expect(
    await runDoneChecks(db, NOW + 30 * 60_000, stub([{ id: 'a', verdict: 'open' }]), onlyWork, NOW + 60_000),
  ).toEqual([]);
  expect(await runDoneChecks(db, NOW + HOUR, stub([{ id: 'a', verdict: 'open' }]), onlyWork, NOW + 60_000)).toEqual([
    'work',
  ]);
  expect(JSON.parse((db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string }).value)).toEqual({
    tries: 2,
  });
});

test('no more than two tries a day', async () => {
  const db = openDb(':memory:');
  item(db, 'a', {});
  let runs = 0;
  const fail = async () => {
    runs++;
  };
  const onlyWork = async (_db: unknown, p: string) => p === 'personal';
  await runDoneChecks(db, NOW, fail, onlyWork);
  await runDoneChecks(db, NOW + 61 * 60_000, fail, onlyWork);
  expect(await runDoneChecks(db, NOW + 3 * 60 * 60_000, fail, onlyWork)).toEqual([]);
  expect(runs).toBe(2);
});

test('a failed pass that saved verdicts is not retried', async () => {
  const db = openDb(':memory:');
  item(db, 'a', {});
  item(db, 'b', {});
  const save = stub([{ id: 'a', verdict: 'open' }]);
  const partial: typeof save = async (...args) => {
    await save(...args);
    throw new Error('limit');
  };
  const onlyWork = async (_db: unknown, p: string) => p === 'personal';
  expect(await runDoneChecks(db, NOW, partial, onlyWork)).toEqual(['work']);
  expect(scanOf(db, 'work').error).toBe('limit');
  expect(await runDoneChecks(db, NOW + 2 * 60 * 60_000, partial, onlyWork)).toEqual([]);
});

test('one profile failing does not hide the other', async () => {
  const db = openDb(':memory:');
  item(db, 'a', {});
  item(db, 'b', {}, OLD, 'personal');
  const ok = stub([{ id: 'b', verdict: 'open' }]);
  const model: typeof ok = (prompt, tools, done, profile, onResult) =>
    profile === 'work' ? Promise.reject(new Error('boom')) : ok(prompt, tools, done, profile, onResult);
  expect(await runDoneChecks(db, NOW, model, async () => false)).toEqual(['work', 'personal']);
  expect(scanOf(db, 'work').error).toBe('boom');
  expect(scanOf(db, 'personal').error).toBeUndefined();
  expect(scanOf(db, 'personal').counts?.checked).toBe(1);
  expect(db.prepare("SELECT 1 FROM meta WHERE key = 'scan:donecheck'").get()).toBeNull();
});

test('checkPrompt searches my Slack by user id and Gmail sent mail', () => {
  const tasks = [{ id: 't1', title: 'Send the deck', source: 'slack', source_url: null }] as CheckTask[];
  const work = ['claude_ai_Slack', 'claude_ai_Linear', 'claude_ai_Gmail', 'claude_ai_Sentry'];
  const withSlack = checkPrompt(tasks, Date.now(), work, 'U123');
  expect(withSlack).toContain('from:<@U123>');
  expect(withSlack).toContain('in:sent');
  expect(withSlack).toContain('Linear issues');
  expect(withSlack).not.toContain('from:me');
  expect(withSlack).toContain('with slack_search_public_and_private');
  expect(withSlack).toContain('permalink of the message');
  const noSlack = checkPrompt(tasks, Date.now(), work, null);
  expect(noSlack).not.toContain('Slack messages');
  expect(noSlack).toContain('my sent mail (in:sent)');
});

test('checkPrompt names a text-only task by its first line', () => {
  const tasks = [
    { id: 't1', title: null, text: 'Send the deck\nto Ada', source: null, source_url: null },
  ] as CheckTask[];
  const prompt = checkPrompt(tasks, Date.now(), ['claude_ai_Gmail'], null);
  expect(prompt).toContain('] Send the deck');
  expect(prompt).not.toContain('null');
});

test('checkPrompt names only the sources the profile has connected', () => {
  const tasks = [{ id: 't1', title: 'Send the deck', source: 'gmail', source_url: null }] as CheckTask[];
  const personal = checkPrompt(tasks, Date.now(), ['claude_ai_Gmail', 'claude_ai_Google_Calendar'], 'U123');
  expect(personal).toContain('my sent mail (in:sent)');
  expect(personal).toContain('viewUrl');
  expect(personal).not.toContain('from:<@U123>');
  expect(personal).not.toContain('Linear');
  const slackOnly = checkPrompt(tasks, Date.now(), ['claude_ai_Slack'], 'U123');
  expect(slackOnly).toContain('from:<@U123>');
  expect(slackOnly).not.toContain('in:sent');
  expect(slackOnly).not.toContain('viewUrl');
});

test('a profile with no connected sources skips the model pass', async () => {
  const db = openDb(':memory:');
  item(db, 'a', {});
  let called = false;
  const model = Object.assign(
    async () => {
      called = true;
    },
    { servers: async () => ['claude_ai_Google_Calendar'] },
  );
  expect(await doneCheck(db, 'work', NOW, model)).toEqual({
    checked: 1,
    closed: 0,
    saved: 0,
    unsaved: 1,
    connectors: 0,
  });
  expect(called).toBe(false);
});

test("Check now runs one profile, records its scan, counts as the day's try and refuses at the usage limit", async () => {
  const db = openDb(':memory:');
  item(db, 'a', {});
  const calls: { prompt: string; names: string[] }[] = [];
  let limit = false;
  const routes = scanRoutes({
    'donecheck:work': doneCheckScan('work', stub([{ id: 'a', verdict: 'open' }], calls), async () => limit),
  });
  const call = async () => {
    const res = new Reply();
    await routes['POST /scan']({
      req: new Request('http://x'),
      res,
      url: new URL('http://x/scan?name=donecheck:work'),
      device: 'd',
      getDb: () => db,
    });
    const r = await res.response;
    return { status: r.status, body: await r.json() };
  };
  expect(await call()).toEqual({
    status: 200,
    body: { counts: { checked: 1, closed: 0, saved: 1, unsaved: 0, rejected: 0 } },
  });
  expect(scanOf(db, 'work').counts?.saved).toBe(1);
  expect(db.prepare("SELECT value FROM meta WHERE key LIKE 'donecheck:work:%'").all()).toEqual([
    { value: '{"tries":1}' },
  ]);
  limit = true;
  expect((await call()).status).toBe(409);
  expect(calls.length).toBe(1);
});

test('a dry run answers every verdict and leaves the db unchanged', async () => {
  const db = openDb(':memory:');
  db.prepare('INSERT INTO shipped_prs (profile, id, title, repo, url, at) VALUES (?, ?, ?, ?, ?, ?)').run(
    'work',
    'p1',
    'Add the gateway',
    'org/api',
    'https://github.com/org/api/pull/41',
    NOW - DAY,
  );
  item(db, 'pr', { source_url: 'https://github.com/org/api/pull/41' });
  item(db, 'shown', {});
  item(db, 'madeup', {});
  item(db, 'silent', {});
  const dump = () =>
    JSON.stringify([
      db.prepare('SELECT * FROM items ORDER BY id').all(),
      db.prepare('SELECT * FROM meta ORDER BY key').all(),
    ]);
  const before = dump();
  const model = stub(
    [
      { id: 'shown', verdict: 'done', url: 'https://x.slack.com/archives/C1/p1', reason: 'Replied' },
      { id: 'madeup', verdict: 'done', url: 'https://x.slack.com/archives/C1/p9', reason: 'Guess' },
    ],
    [],
    ['https://x.slack.com/archives/C1/p1'],
  );
  const routes = scanRoutes({ 'donecheck:work': doneCheckScan('work', model, async () => false) });
  const res = new Reply();
  await routes['POST /scan']({
    req: new Request('http://x'),
    res,
    url: new URL('http://x/scan?name=donecheck:work&dry=1'),
    device: 'd',
    getDb: () => db,
  });
  const r = await res.response;
  const { dry } = (await r.json()) as {
    dry: { closed: number; rows: { id: string; verdict: string; kept: boolean }[] };
  };
  expect(dump()).toBe(before);
  expect(dry.closed).toBe(2);
  expect(dry.rows.map((x) => [x.id, x.verdict, x.kept]).sort()).toEqual([
    ['madeup', 'done', false],
    ['pr', 'done', true],
    ['shown', 'done', true],
    ['silent', 'unsaved', false],
  ]);
});
