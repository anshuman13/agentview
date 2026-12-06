import { describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { openDb } from '../core/db.js';
import { applyChanges } from '../core/sync.js';
import { docReader, readSaved } from './transcriptDocs.js';
import { reopenPatch } from '../../../shared/build/autoDone.js';
import {
  TRIES,
  actionId,
  dropStaleUnassigned,
  dropTwinActions,
  readable,
  dueAt,
  dueMeetings,
  expireSuggested,
  markTried,
  pruneTried,
  saveNotes,
  saveTranscripts,
  searchTranscripts,
  transcriptPrompt,
  transcriptText,
} from './transcripts.js';

const MIN = 60_000;
const tempRoot = () => {
  const dir = process.env.AGENTVIEW_LIMITS_DIR;
  if (!dir) throw new Error('AGENTVIEW_LIMITS_DIR is not set');
  fs.mkdirSync(dir, { recursive: true });
  return fs.mkdtempSync(path.join(dir, 'tx-'));
};
const now = Date.parse('2026-10-26T16:00:00Z');
const meeting = (id: string, endedAgo: number, fields: Record<string, string> = {}) => ({
  table: 'meetings',
  id,
  profile: 'work' as const,
  updated_at: 1,
  fields: { title: id, starts_at: now - endedAgo - 30 * MIN, ends_at: now - endedAgo, ...fields },
});

describe('transcripts', () => {
  it('lists recorded actions by their shown title and skips blank ones', () => {
    const db = openDb(':memory:');
    const act = (id: string, title: string | null, text: string | null) => ({
      table: 'items',
      id,
      profile: 'work' as const,
      updated_at: 1,
      fields: { title, text, source: 'action', status: 'open', meeting_id: 'cal:a' },
    });
    applyChanges(db, [
      meeting('cal:a', 5 * MIN),
      act('a1', null, 'Send the deck\nto Ada'),
      act('a2', 'Book room', null),
      act('a3', null, ' '),
    ]);
    const m = { id: 'cal:a', title: 'Sync', starts_at: now - 35 * MIN, ends_at: now - 5 * MIN, room_me: null };
    const lines = transcriptPrompt(db, 'work', [m], '')
      .split('\n')
      .filter((l) => l.startsWith('  - '));
    expect(lines.sort()).toEqual(['  - Book room', '  - Send the deck']);
  });

  it('gives a meeting two tries when the previous one had no transcript', () => {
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
    for (let i = 1; i <= 2; i++) markTried(db, 'work', due, now + i * 15 * MIN);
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
    for (let i = 1; i <= TRIES; i++) {
      expect(dueMeetings(db, 'work', now + i * 15 * MIN)).toHaveLength(3);
      markTried(db, 'work', due, now + i * 15 * MIN);
    }
    expect(dueMeetings(db, 'work', now + 300 * MIN).map((m) => m.id)).toEqual(['cal:later']);
    expect(db.prepare("SELECT transcript, tries FROM meetings WHERE id = 'cal:just'").get()).toEqual({
      transcript: 'missing',
      tries: TRIES,
    });
    pruneTried(db, now + 2 * 24 * 60 * MIN);
    expect(db.prepare("SELECT COUNT(*) AS n FROM meta WHERE key LIKE 'transcript:%'").get()).toEqual({ n: 3 });
    pruneTried(db, now + 4 * 24 * 60 * MIN);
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

  it('moves suggested actions left for a week to unassigned', () => {
    const db = openDb(':memory:');
    const item = (id: string, at: number, rolls: number | null = null, meeting_id: string | null = 'm') => ({
      table: 'items',
      id,
      profile: 'work' as const,
      updated_at: at,
      fields: { title: id, status: 'suggested', rolls, meeting_id },
    });
    const old = now - 8 * 24 * 60 * MIN;
    applyChanges(db, [
      item('old', old),
      item('new', now - 60 * MIN),
      item('rolled', old, 3),
      item('slack', old, null, null),
    ]);
    expect(expireSuggested(db, now)).toBe(1);
    expect(db.prepare('SELECT id, status FROM items ORDER BY id').all()).toEqual([
      { id: 'new', status: 'suggested' },
      { id: 'old', status: 'unassigned' },
      { id: 'rolled', status: 'suggested' },
      { id: 'slack', status: 'suggested' },
    ]);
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
        fields: reopenPatch('auto-done was-unassigned aged-out', 'suggested'),
      },
    ]);
    expect(dropStaleUnassigned(db, now + 4 * day)).toBe(1);
    expect(db.prepare("SELECT id, status, tags FROM items WHERE id IN ('fresh', 'stale') ORDER BY id").all()).toEqual([
      { id: 'fresh', status: 'dismissed', tags: 'auto-done was-unassigned aged-out' },
      { id: 'stale', status: 'unassigned', tags: 'keep-open' },
    ]);
  });

  it('deletes once the unassigned personal actions of a work twin meeting', () => {
    const db = openDb(':memory:');
    const m = (id: string, profile: 'work' | 'personal') => ({
      table: 'meetings',
      id,
      profile,
      updated_at: 1,
      fields: { title: id },
    });
    const a = (id: string, meeting_id: string, status: string) => ({
      table: 'items',
      id,
      profile: 'personal' as const,
      updated_at: 1,
      fields: { title: id, source: 'action', status, meeting_id },
    });
    applyChanges(db, [
      m('cal:twin', 'work'),
      m('cal:twin', 'personal'),
      m('cal:solo', 'personal'),
      a('twin-un', 'cal:twin', 'unassigned'),
      a('twin-open', 'cal:twin', 'open'),
      a('solo-un', 'cal:solo', 'unassigned'),
    ]);
    expect(dropTwinActions(db, now)).toBe(1);
    expect(db.prepare('SELECT id, deleted FROM items ORDER BY id').all()).toEqual([
      { id: 'solo-un', deleted: 0 },
      { id: 'twin-open', deleted: 0 },
      { id: 'twin-un', deleted: 1 },
    ]);
    applyChanges(db, [a('twin-un2', 'cal:twin', 'unassigned')]);
    expect(dropTwinActions(db, now + MIN)).toBe(0);
  });

  it('reads saved tool outputs in chunks and nothing else', () => {
    const root = tempRoot();
    const dir = path.join(root, 'projects', 'p', 's', 'tool-results');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'out.txt'), JSON.stringify({ fileContent: 'x'.repeat(40_000) }));
    fs.writeFileSync(path.join(root, 'secret.txt'), 'no');
    expect(readSaved(root, path.join(dir, 'out.txt'), 30_000)).toBe(
      `${'x'.repeat(10_000)}\n[characters 30000-40000 of 40000]`,
    );
    expect(() => readSaved(root, path.join(root, 'secret.txt'))).toThrow('Only saved tool outputs');
    expect(() => readSaved(root, path.join(dir, '..', '..', '..', '..', 'secret.txt'))).toThrow(
      'Only saved tool outputs',
    );
  });

  it('takes each doc read from the stream, and a saved output whole', () => {
    const root = tempRoot();
    const dir = path.join(root, 'projects', 'p', 's', 'tool-results');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'mcp-out.txt');
    fs.writeFileSync(
      file,
      JSON.stringify([{ type: 'text', text: JSON.stringify({ fileContent: 'Kim: the long one' }) }]),
    );
    const a = 'A'.repeat(30),
      b = 'B'.repeat(30);
    const use = (id: string, name: string, input: object) => ({
      type: 'assistant',
      message: { content: [{ type: 'tool_use', id, name, input }] },
    });
    const result = (id: string, content: unknown, is_error = false) => ({
      type: 'user',
      message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error }] },
    });
    const docs = docReader(root);
    [
      use('1', 'mcp__claude_ai_Google_Drive__read_file_content', { fileId: a }),
      result('1', [{ type: 'text', text: JSON.stringify({ fileContent: 'Ola: short' }) }]),
      use('2', 'mcp__claude_ai_Google_Docs__read_doc', { documentId: `https://docs.google.com/document/d/${b}/edit` }),
      result(
        '2',
        `<persisted-output>\nOutput too large. Full output saved to: ${file}\n\nPreview: Kim: the</persisted-output>`,
      ),
      use('3', 'mcp__claude_ai_Google_Calendar__get_event', { eventId: 'C'.repeat(30) }),
      result('3', 'event'),
      use('4', 'mcp__claude_ai_Google_Drive__read_file_content', { fileId: a }),
      result('4', 'failed', true),
    ].forEach(docs.see);
    expect(docs.textFor(`https://docs.google.com/document/d/${a}/edit`, false)).toEqual({ doc: a, text: 'Ola: short' });
    expect(docs.textFor(`https://docs.google.com/document/d/${b}`, false)).toEqual({
      doc: b,
      text: 'Kim: the long one',
    });
    expect(docs.textFor('https://docs/unknown', true)).toBeNull();
    const one = docReader(root);
    [use('1', 'read_file_content', { fileId: a }), result('1', 'Ola: hi')].forEach(one.see);
    expect(one.textFor('', true)).toEqual({ doc: a, text: 'Ola: hi' });
    expect(one.textFor('', false)).toBeNull();
  });

  it('finds meetings by every word of their transcript', () => {
    const db = openDb(':memory:');
    applyChanges(db, [meeting('cal:a', 60 * MIN), meeting('cal:b', MIN), meeting('cal:gone', MIN)]);
    applyChanges(db, [
      { table: 'meetings', id: 'cal:gone', profile: 'work', updated_at: 2, deleted: true, fields: {} },
    ]);
    const long = `${'Intro. '.repeat(20)}Øystein: we ship the Rollout on friday. ${'Outro. '.repeat(20)}`;
    saveTranscripts(
      db,
      'work',
      [
        { id: 'cal:a', doc: 'd1', text: long },
        { id: 'cal:b', doc: 'd2', text: 'Kim: rollout later' },
        { id: 'cal:gone', doc: 'd3', text: 'rollout' },
      ],
      now,
    );
    expect(searchTranscripts(db, 'ROLLOUT').map((h) => h.id)).toEqual(['cal:b', 'cal:a']);
    const [hit] = searchTranscripts(db, 'øystein friday');
    expect(hit.id).toBe('cal:a');
    expect(hit.snippet).toMatch(/^\.\.\..*Øystein: we ship the Rollout on friday.*\.\.\.$/);
    expect(searchTranscripts(db, 'rollout nothing')).toEqual([]);
    expect(searchTranscripts(db, '"Rollout," friday?').map((h) => h.id)).toEqual(['cal:a']);
    applyChanges(db, [{ ...meeting('cal:p', 0), profile: 'personal' }]);
    saveTranscripts(db, 'personal', [{ id: 'cal:p', doc: 'd4', text: 'rollout at home' }], now);
    expect(searchTranscripts(db, 'rollout', 'work').map((h) => h.id)).toEqual(['cal:b', 'cal:a']);
    expect(searchTranscripts(db, 'rollout', 'personal').map((h) => h.id)).toEqual(['cal:p']);
    saveTranscripts(
      db,
      'personal',
      [{ id: 'cal:p', doc: 'd4', text: '## **Budget** Nov 24\n- [Sara](mailto:sara@x.se) spoke' }],
      now,
    );
    expect(searchTranscripts(db, 'budget', 'personal')[0].snippet).toBe('Budget Nov 24 Sara spoke');
    expect(transcriptText(db, 'work', 'cal:b')).toBe('Kim: rollout later');
    expect(transcriptText(db, 'personal', 'cal:b')).toBeNull();
    expect(transcriptText(db, 'personal', 'cal:p')).toBe('Budget Nov 24\n• Sara spoke');
    expect(readable('## **Notes**  \n\n\n\n  - [*survey*](https://x.y) \\[00:01\\] 2 \\* 3\n**Kim**: hi')).toBe(
      'Notes\n\n  • survey [00:01] 2 * 3\nKim: hi',
    );
  });
});

describe('dueAt', () => {
  it('puts a bare day on its local morning and keeps a clock time', () => {
    expect(dueAt('2026-10-28')).toBe(new Date(2026, 9, 28, 9).getTime());
    expect(dueAt('2026-10-27T08:00:00')).toBe(new Date(2026, 9, 27, 8).getTime());
    expect(dueAt(null)).toBeNaN();
  });
});
