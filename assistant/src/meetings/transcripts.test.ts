import { describe, expect, it } from 'bun:test';
import { getMeta, openDb, setMeta } from '../core/db.js';
import { applyChanges } from '../core/sync.js';
import {
  TRIES,
  actionId,
  dueMeetings,
  markTried,
  pruneTried,
  saveNotes,
  saveTranscripts,
  searchTranscripts,
  startTranscripts,
} from './transcripts.js';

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
  it('finds a meeting by a word that was said and by its time, with the lines around it', () => {
    const db = openDb(':memory:');
    const at = (day: string) => new Date(`${day}T10:00:00`).getTime();
    const held = { 'cal:spring': '2026-03-04', 'cal:rollout': '2026-10-13', 'cal:prices': '2026-10-21' };
    applyChanges(
      db,
      Object.entries(held).map(([id, day]) => ({ ...meeting(id, 0), fields: { title: id, starts_at: at(day) } })),
    );
    const said = (id: string, text: string) => ({ id, doc: 'd', text });
    saveTranscripts(db, 'work', [
      said('cal:spring', '**Lin Chen:** The training was short.'),
      said(
        'cal:rollout',
        [
          'The training is planned.',
          '### 00:01:05',
          '**Ada Lovelace:** When do the shops get the vans?',
          '',
          '**Alan Turing:** On the 25th. The training is a week before.',
          '',
          '**Grace Hopper:** Then we need the trainer by Friday.',
        ].join('\n'),
      ),
      said('cal:prices', '**Barbara Liskov:** Do we take the old voucher too?'),
    ]);
    const ids = (q: string, span = {}) => searchTranscripts(db, q, 'work', 50, span).map((h) => h.id);
    expect(ids('training')).toEqual(['cal:rollout', 'cal:spring']);
    expect(ids('training', { from: at('2026-10-01'), to: at('2026-11-01') })).toEqual(['cal:rollout']);
    expect(ids('voucher', { from: at('2026-03-02'), to: at('2026-03-21') })).toEqual([]);
    expect(searchTranscripts(db, 'TRAINING', 'work')[0].spot).toEqual({
      who: 'Alan Turing',
      sentence: 'The training is a week before.',
      lines: [
        { who: 'Ada Lovelace', text: 'When do the shops get the vans?' },
        { who: 'Alan Turing', text: 'On the 25th. The training is a week before.' },
        { who: 'Grace Hopper', text: 'Then we need the trainer by Friday.' },
      ],
      at: 1,
    });
  });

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

  it('keeps the tasks of an old meeting, also when its summary is made again', async () => {
    const db = openDb(':memory:');
    const today = Date.now();
    const old = today - 31 * 24 * 60 * MIN;
    applyChanges(db, [
      {
        ...meeting('cal:old', 0),
        fields: { title: 'Planning', starts_at: old - 30 * MIN, ends_at: old, transcript: 'done' },
      },
    ]);
    const actions = [
      { title: 'Book the room', context: '', due: null, owner: 'maybe' as const },
      { title: 'Write the FAQ', context: '', due: null, owner: 'nobody' as const },
    ];
    const notes = { id: 'cal:old', summary: 'Done.', doc_url: '', room: null, actions, others: [] };
    const tasks = () => db.prepare('SELECT title, status, deleted FROM items ORDER BY title').all();
    const kept = [
      { title: 'Book the room', status: 'suggested', deleted: 0 },
      { title: 'Write the FAQ', status: 'unassigned', deleted: 0 },
    ];
    saveNotes(db, 'work', [notes], old);
    // The round also clears this mark, which tells that it ran.
    setMeta(db, 'transcript:work:cal:old', `1,${old}`);
    startTranscripts(() => db);
    for (let i = 0; i < 100 && getMeta(db, 'transcript:work:cal:old'); i++) await Bun.sleep(10);
    expect(getMeta(db, 'transcript:work:cal:old')).toBeFalsy();
    expect(tasks()).toEqual(kept);
    saveNotes(db, 'work', [{ ...notes, summary: 'Made again.', actions: [] }], today);
    expect(db.prepare('SELECT summary FROM meetings').get()).toEqual({ summary: 'Made again.' });
    expect(tasks()).toEqual(kept);
  });
});
