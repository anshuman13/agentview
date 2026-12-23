import { describe, expect, it } from 'bun:test';
import { openDb } from '../core/db.js';
import { applyChanges } from '../core/sync.js';
import { TRIES, actionId, dropStaleUnassigned, dueMeetings, markTried, pruneTried, saveNotes } from './transcripts.js';

const MIN = 60_000;
const now = Date.parse('2026-10-26T16:00:00Z');
const meeting = (id: string, endedAgo: number, fields: Record<string, string> = {}) => ({
  table: 'meetings',
  id,
  profile: 'work' as const,
  updated_at: 1,
  fields: { title: id, starts_at: now - endedAgo - 30 * MIN, ends_at: now - endedAgo, ...fields },
});

describe('transcripts', () => {
  it('gives a meeting fewer tries when the previous one had no transcript', () => {
    const db = openDb(':memory:');
    const day = 24 * 60 * MIN;
    applyChanges(db, [
      {
        ...meeting('cal:old', 7 * day),
        fields: { title: 'Standup', starts_at: now - 7 * day, ends_at: now - 7 * day + 15 * MIN, transcript: 'done' },
      },
      {
        ...meeting('cal:new', 5 * MIN),
        fields: { title: 'Standup', starts_at: now - 20 * MIN, ends_at: now - 5 * MIN },
      },
      {
        ...meeting('cal:other', 5 * MIN),
        fields: { title: 'Planning', starts_at: now - 20 * MIN, ends_at: now - 5 * MIN },
      },
    ]);
    const due = dueMeetings(db, 'work', now);
    expect(due.map((m) => m.id).sort()).toEqual(['cal:new', 'cal:other']);
    markTried(db, 'work', due, now);
    markTried(db, 'work', due, now + 15 * MIN);
    // Notes that come 40 minutes after the meeting are still found.
    expect(dueMeetings(db, 'work', now + 45 * MIN)).toHaveLength(2);
    markTried(db, 'work', due, now + 45 * MIN);
    markTried(db, 'work', due, now + 105 * MIN);
    expect(
      db.prepare("SELECT id, transcript FROM meetings WHERE id IN ('cal:new', 'cal:other') ORDER BY id").all(),
    ).toEqual([
      { id: 'cal:new', transcript: 'missing' },
      { id: 'cal:other', transcript: 'waiting' },
    ]);
  });

  it('picks unprocessed calendar meetings that ended in the last days, a few times', () => {
    const db = openDb(':memory:');
    applyChanges(db, [
      meeting('cal:just', 1 * MIN),
      meeting('cal:hours', 5 * 60 * MIN),
      meeting('cal:old', 4 * 24 * 60 * MIN),
      meeting('cal:later', -200 * MIN),
      meeting('cal:done', 5 * MIN, { summary: 'x' }),
      meeting('local', 5 * MIN),
      meeting('cal:early', 5 * MIN, { summary: 'x', transcript: 'waiting' }),
      meeting('cal:gone', 5 * MIN, { transcript: 'missing' }),
    ]);
    const due = dueMeetings(db, 'work', now);
    expect(due.map((m) => m.id)).toEqual(['cal:hours', 'cal:early', 'cal:just']);
    markTried(db, 'work', due, now, true);
    expect(dueMeetings(db, 'work', now + 5 * MIN)).toEqual([]);
    expect(db.prepare("SELECT transcript FROM meetings WHERE id = 'cal:just'").get()).toEqual({ transcript: null });
    let at = now;
    for (let i = 1; i <= TRIES; i++) {
      at += Math.min(15 * 2 ** Math.max(i - 2, 0), 12 * 60) * MIN;
      const left = dueMeetings(db, 'work', at).map((m) => m.id);
      expect(left).toEqual(expect.arrayContaining(['cal:hours', 'cal:early', 'cal:just']));
      markTried(db, 'work', due, at);
    }
    expect(dueMeetings(db, 'work', at + 12 * 60 * MIN).map((m) => m.id)).toEqual(['cal:later']);
    expect(db.prepare("SELECT transcript, tries FROM meetings WHERE id = 'cal:just'").get()).toEqual({
      transcript: 'missing',
      tries: TRIES,
    });
    pruneTried(db, at + 2 * 24 * 60 * MIN);
    expect(db.prepare("SELECT COUNT(*) AS n FROM meta WHERE key LIKE 'transcript:%'").get()).toEqual({ n: 3 });
    pruneTried(db, at + 4 * 24 * 60 * MIN);
    expect(db.prepare("SELECT COUNT(*) AS n FROM meta WHERE key LIKE 'transcript:%'").get()).toEqual({ n: 0 });
  });

  it('skips solo meetings but keeps ones with attendees or no people', () => {
    const db = openDb(':memory:');
    applyChanges(db, [
      meeting('cal:solo', 5 * MIN, { people: '[]' }),
      meeting('cal:team', 5 * MIN, { people: '["Kari"]' }),
      meeting('cal:old', 5 * MIN),
    ]);
    expect(
      dueMeetings(db, 'work', now)
        .map((m) => m.id)
        .sort(),
    ).toEqual(['cal:old', 'cal:team']);
  });

  it('saves the summary, sorts actions by owner and adds each once', () => {
    const db = openDb(':memory:');
    applyChanges(db, [meeting('cal:a', MIN, { notes: 'mine' }), meeting('cal:b', MIN), meeting('cal:c', -MIN)]);
    const n = (id: string) => ({
      id,
      summary: ' Done. ',
      doc_url: 'https://docs/x',
      room: 'Room 5',
      actions: [
        { title: 'Send the slides', context: 'Kim asked.', due: '2026-10-28T09:00:00Z', owner: 'me' as const },
        { title: 'Book the room', context: 'Said from the room.', due: null, owner: 'maybe' as const },
        { title: 'Write the FAQ', context: 'Nobody took it.', due: null, owner: 'nobody' as const },
      ],
      others: [{ who: 'Kim', what: 'Draft the post' }],
    });
    expect(saveNotes(db, 'work', [n('cal:a'), n('cal:b'), n('cal:gone')], now)).toBe(6);
    expect(db.prepare("SELECT title FROM items WHERE meeting_id = 'cal:b'").all()).toEqual([
      { title: 'Write the FAQ' },
    ]);
    expect(
      db
        .prepare(
          "SELECT id, summary, notes, transcript, room, others FROM meetings WHERE id IN ('cal:a', 'cal:b') ORDER BY id",
        )
        .all(),
    ).toEqual([
      {
        id: 'cal:a',
        summary: 'Done.',
        notes: 'mine',
        transcript: 'done',
        room: 'Room 5',
        others: '[{"who":"Kim","what":"Draft the post"}]',
      },
      {
        id: 'cal:b',
        summary: 'Done.',
        notes: null,
        transcript: 'done',
        room: 'Room 5',
        others: '[{"who":"Kim","what":"Draft the post"}]',
      },
    ]);
    const task = db
      .prepare('SELECT title, text, source, source_url, people, at, status, meeting_id FROM items WHERE id = ?')
      .get(actionId('cal:a', 'Send the slides'));
    expect(task).toEqual({
      title: 'Send the slides',
      text: 'Kim asked.',
      source: 'action',
      source_url: 'https://docs/x',
      people: 'cal:a',
      at: Date.parse('2026-10-28T09:00:00Z'),
      status: 'open',
      meeting_id: 'cal:a',
    });
    const status = (title: string) =>
      (db.prepare('SELECT status FROM items WHERE id = ?').get(actionId('cal:a', title)) as { status: string }).status;
    expect([status('Book the room'), status('Write the FAQ')]).toEqual(['suggested', 'unassigned']);
    db.prepare("UPDATE items SET status = 'done' WHERE id = ?").run(actionId('cal:a', 'Send the slides'));
    const sure = { ...n('cal:a'), actions: n('cal:a').actions.map((a) => ({ ...a, owner: 'me' as const })) };
    saveNotes(db, 'work', [sure], now + MIN);
    expect([status('Send the slides'), status('Book the room'), status('Write the FAQ')]).toEqual([
      'done',
      'open',
      'open',
    ]);
    saveNotes(db, 'work', [n('cal:c')], now);
    expect(db.prepare("SELECT transcript FROM meetings WHERE id = 'cal:c'").get()).toEqual({ transcript: 'waiting' });
  });

  it('does not add an action already tracked or recently closed from another source', () => {
    const db = openDb(':memory:');
    const day = 24 * 60 * MIN;
    const task = (id: string, title: string, status: string, at: number) => ({
      table: 'items',
      id,
      profile: 'work' as const,
      updated_at: at,
      fields: { title, status, source: id.split(':')[0] },
    });
    applyChanges(db, [
      meeting('cal:a', MIN),
      task('job:1', 'Review the gateway PR', 'open', now - 40 * day),
      task('slack:2', 'Write the launch notes', 'dismissed', now - 20 * day),
      task('gmail:3', 'Order new badges', 'dismissed', now - 40 * day),
    ]);
    const actions = ['Review gateway PR today', 'Write launch notes', 'Order new badges'].map((title) => ({
      title,
      context: '',
      due: null,
      owner: 'me' as const,
    }));
    saveNotes(db, 'work', [{ id: 'cal:a', summary: 'Done.', doc_url: '', room: null, actions, others: [] }], now);
    expect(db.prepare("SELECT title FROM items WHERE meeting_id = 'cal:a'").all()).toEqual([
      { title: 'Order new badges' },
    ]);
  });

  it('leaves a personal copy of a work meeting to work', () => {
    const db = openDb(':memory:');
    const personal = (id: string) => ({ ...meeting(id, 5 * MIN), profile: 'personal' as const });
    applyChanges(db, [
      meeting('cal:both', 5 * MIN),
      meeting('cal:gone', 5 * MIN),
      personal('cal:both'),
      personal('cal:gone'),
      personal('cal:home'),
    ]);
    applyChanges(db, [
      { table: 'meetings', id: 'cal:gone', profile: 'work', updated_at: 2, deleted: true, fields: {} },
    ]);
    expect(dueMeetings(db, 'personal', now).map((m) => m.id)).toEqual(['cal:gone', 'cal:home']);
    expect(dueMeetings(db, 'work', now).map((m) => m.id)).toEqual(['cal:both']);
    const actions = [{ title: 'Send the slides', context: '', due: null, owner: 'nobody' as const }];
    saveNotes(
      db,
      'personal',
      ['cal:both', 'cal:home'].map((id) => ({ id, summary: 'Done.', doc_url: '', room: null, actions, others: [] })),
      now,
    );
    expect(db.prepare("SELECT meeting_id FROM items WHERE profile = 'personal'").all()).toEqual([
      { meeting_id: 'cal:home' },
    ]);
    expect(db.prepare("SELECT summary FROM meetings WHERE profile = 'personal' AND id = 'cal:both'").get()).toEqual({
      summary: 'Done.',
    });
  });

  it('dismisses unassigned actions of meetings older than 14 days, once, and leaves restored ones', () => {
    const db = openDb(':memory:');
    const day = 24 * 60 * MIN;
    const m = (id: string, ago: number) => ({
      table: 'meetings',
      id,
      profile: 'work' as const,
      updated_at: 1,
      fields: { title: id, starts_at: now - ago * day },
    });
    const a = (id: string, meeting_id: string, status: string, tags: string | null = null) => ({
      table: 'items',
      id,
      profile: 'work' as const,
      updated_at: now - 10 * day,
      fields: { title: id, text: 'ctx', source: 'action', status, meeting_id, tags },
    });
    applyChanges(db, [
      m('old', 15),
      m('recent', 13),
      a('stale', 'old', 'unassigned'),
      a('fresh', 'recent', 'unassigned'),
      a('kept', 'old', 'unassigned', 'keep-open'),
      a('mine', 'old', 'open'),
    ]);
    expect(dropStaleUnassigned(db, now)).toBe(1);
    const rows = () => db.prepare('SELECT id, status, tags, text FROM items ORDER BY id').all();
    expect(rows()).toEqual([
      { id: 'fresh', status: 'unassigned', tags: null, text: 'ctx' },
      { id: 'kept', status: 'unassigned', tags: 'keep-open', text: 'ctx' },
      { id: 'mine', status: 'open', tags: null, text: 'ctx' },
      { id: 'stale', status: 'dismissed', tags: 'auto-done was-unassigned aged-out', text: 'ctx' },
    ]);
    expect(dropStaleUnassigned(db, now + MIN)).toBe(0);
    applyChanges(db, [
      {
        table: 'items',
        id: 'stale',
        profile: 'work',
        updated_at: now + 2 * MIN,
        fields: { status: 'unassigned', tags: 'keep-open' },
      },
    ]);
    expect(dropStaleUnassigned(db, now + 4 * day)).toBe(1);
    expect(db.prepare("SELECT id, status, tags FROM items WHERE id IN ('fresh', 'stale') ORDER BY id").all()).toEqual([
      { id: 'fresh', status: 'dismissed', tags: 'auto-done was-unassigned aged-out' },
      { id: 'stale', status: 'unassigned', tags: 'keep-open' },
    ]);
  });
});
