import type { Database } from 'bun:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { HOUR } from '../../../shared/time.js';
import { getMeta, openDb, setMeta } from '../core/db.js';
import { applyChanges } from '../core/sync.js';
import { pushQueued } from '../slack/hold.js';
import { list } from '../thread/lookup.js';
import type { run } from '../slack/run.js';
import { judge, type Judged, saveJudged, toJudge } from './judge.js';
import { bringUp, focusOf, type Item, NEVER, openItems, sameOf } from './rules.js';
import { rulesChanged, rulesOf, toldFields } from './tell.js';

const at = (h: number, m = 0, day = 13) => new Date(2027, 0, day, h, m).getTime();
const NOW = at(9, 42);

let db: Database;
beforeEach(() => {
  db = openDb(':memory:');
});
afterEach(() => db.close());

const put = (id: string, fields: Record<string, string | number | null> = {}, t = NOW - HOUR) =>
  applyChanges(db, [
    {
      table: 'items',
      id,
      profile: 'work',
      updated_at: t,
      fields: { title: id, status: 'open', source: 'slack', people: `${id} · #design`, ...fields },
    },
  ]);
const items = () => openItems(db, 'work');
const item = (id: string) => items().find((r) => r.id === id) as Item;
const focus = (id: string) => focusOf(item(id));
const save = (found: Judged['items'], together: Judged['together'] = [], now = NOW) =>
  saveJudged(db, 'work', toJudge(db, 'work', now), { items: found, together }, now);
// The model, which calls save_times with `out`, or fails.
const model = (out: Judged | null) =>
  (async (_prompt: string, _model: string, tools: { handler: (a: unknown, b: unknown) => Promise<unknown> }[]) => {
    if (!out) throw new Error('down');
    await tools[0].handler(out, {});
    return '';
  }) as unknown as typeof run;
const tell = (id: string, a: Parameters<typeof toldFields>[0], now = NOW) => {
  applyChanges(db, [
    { table: 'thread', id, profile: 'work', updated_at: now, fields: { at: now, text: id, ...toldFields(a) } },
  ]);
  rulesChanged(db, 'work', now);
};
const FRIDAY = '2027-01-15T10:00';

describe('when things come up', () => {
  it('holds what can wait, and shows what is due, needed today or not judged', () => {
    put('tyres');
    put('bill', { at: at(16) });
    put('late', { at: at(9, 0, 11) });
    put('ada');
    put('forgotten');
    save([
      { id: 'tyres', when: FRIDAY, why: 'The tyres are changed on Friday.' },
      { id: 'bill', when: FRIDAY },
      { id: 'late', when: FRIDAY },
      { id: 'ada', when: FRIDAY, by: '2027-01-13T12:00' },
      { id: 'made up', when: FRIDAY },
    ]);
    expect(focus('tyres')).toMatchObject({ at: at(10, 0, 15), why: 'The tyres are changed on Friday.' });
    for (const id of ['bill', 'late', 'ada', 'forgotten']) expect(focus(id)?.at).toBe(NOW);
    expect(focus('ada')?.by).toBe(at(12));
    expect(items()).toHaveLength(5);
  });

  it('brings up what waits for an answer before its deadline', () => {
    put('ada');
    save([{ id: 'ada', when: '2027-01-15T15:00', by: '2027-01-15T12:00' }]);
    expect(focus('ada')?.at).toBe(at(11, 0, 15));
  });

  it('brings a held thing up when the person asks again, meets me soon or the day comes', () => {
    for (const id of ['Ada', 'Grace', 'Alan', 'Lin']) put(id);
    put('bill', { source: 'manual', people: null, at: at(12, 0, 14) });
    save(['Ada', 'Grace', 'Alan', 'Lin', 'bill'].map((id) => ({ id, when: FRIDAY })));
    put('Ada', { text: 'And the keys?' }, NOW + 1);
    applyChanges(db, [
      {
        table: 'meetings',
        id: 'm',
        profile: 'work',
        updated_at: NOW,
        fields: { title: '1:1', starts_at: at(11), ends_at: at(12), people: '["Grace"]' },
      },
    ]);
    expect(bringUp(db, 'work', NOW + 2)).toBe(2);
    expect([focus('Ada')?.at, focus('Grace')?.at, focus('Alan')?.at]).toEqual([NOW + 2, NOW + 2, at(10, 0, 15)]);
    expect(bringUp(db, 'work', at(8, 0, 14))).toBe(1);
    expect(focus('bill')?.at).toBe(at(8, 0, 14));
  });

  it('judges what is held again each morning, and nothing twice on one day', () => {
    put('tyres');
    save([{ id: 'tyres', when: FRIDAY }]);
    expect(toJudge(db, 'work', at(16))).toEqual([]);
    expect(toJudge(db, 'work', at(6, 1, 14)).map((r) => r.id)).toEqual(['tyres']);
  });

  it('holds nothing when the model fails, and an urgent thing comes up at once', async () => {
    put('calm');
    put('fire');
    await expect(judge(db, 'work', ['fire'], NOW, model(null))).rejects.toThrow('down');
    expect(focus('calm')).toBeNull();
    expect(focus('fire')?.at).toBe(NOW);
    expect(await judge(db, 'work', [], NOW, model({ items: [{ id: 'calm', when: FRIDAY }], together: [] }))).toBe(1);
    expect(focus('calm')?.at).toBe(at(10, 0, 15));
  });

  it('leaves the tasks of a meeting alone', () => {
    put('from the review', { meeting_id: 'm', status: 'suggested' });
    expect(toJudge(db, 'work', NOW)).toEqual([]);
  });

  it('names what is held when I ask what else waits', () => {
    put('tyres');
    put('ada');
    save([
      { id: 'tyres', when: FRIDAY, why: 'The tyres are changed on Friday.' },
      { id: 'ada', when: 'now' },
    ]);
    expect(list(db, 'work', 'what_waits', {}, NOW).split('\n')).toEqual([
      'task ada: ada (is up now, ada · #design)',
      'task tyres: tyres (comes up 2027-01-15 10:00, tyres · #design, The tyres are changed on Friday.)',
    ]);
  });
});

describe('what I told Mordin', () => {
  const access = { about: 'access requests', when: 'after', time: '13:00' } as const;

  it('brings an access request up after 13:00, with its notification', async () => {
    tell('t1', access);
    expect(rulesOf(db, 'work')).toMatchObject([{ id: 't1', about: 'Access requests', when: 'After 13:00' }]);
    put('ada');
    await judge(db, 'work', ['ada'], NOW, model({ items: [{ id: 'ada', when: 'now', told: 't1' }], together: [] }));
    expect(focus('ada')?.at).toBe(at(13));
    expect(bringUp(db, 'work', NOW + 1)).toBe(0);
    const sent: string[] = [];
    const push = async (a: { id: string }) => sent.push(a.id) > 0;
    await pushQueued(db, 'k', [{ id: 'ada' }], true, push, NOW);
    expect(sent).toEqual([]);
    await pushQueued(db, 'k', [], true, push, at(13));
    expect(sent).toEqual(['ada']);
    expect(getMeta(db, 'k')).toBeNull();
  });

  it('comes up at once after its time, and never when I said so', () => {
    tell('t1', access);
    tell('t2', { about: 'Mail with news', when: 'never' });
    put('ada');
    put('news');
    save(
      [
        { id: 'ada', when: 'now', told: 't1' },
        { id: 'news', when: 'now', told: 't2' },
      ],
      [],
      at(14),
    );
    expect([focus('ada')?.at, focus('news')?.at]).toEqual([at(14), NEVER]);
  });

  it('shows what waited once I take it back, and brings back what it replaced', () => {
    tell('t1', access);
    put('ada');
    save([{ id: 'ada', when: 'now', told: 't1' }]);
    tell('t2', { about: 'Access requests', when: 'after', time: '15:00', replaces: 't1' }, NOW + 1);
    expect(rulesOf(db, 'work').map((r) => r.id)).toEqual(['t2']);
    expect(toJudge(db, 'work', NOW + 2).map((r) => r.id)).toEqual(['ada']);
    const state = (id: string, s: string, now: number) => {
      applyChanges(db, [{ table: 'thread', id, profile: 'work', updated_at: now, fields: { state: s } }]);
      rulesChanged(db, 'work', now);
    };
    state('t2', 'undone', NOW + 3);
    expect(rulesOf(db, 'work').map((r) => r.id)).toEqual(['t1']);
    state('t1', 'stopped', NOW + 4);
    expect(rulesOf(db, 'work')).toEqual([]);
    expect(focus('ada')).toMatchObject({ told: null });
    expect(focus('ada')?.at).toBeLessThanOrEqual(NOW + 4);
  });

  it('refuses a time that is none', () => expect(toldFields({ ...access, time: 'lunch' })).toBeNull());
});

describe('one reply for the same request', () => {
  const files = { name: 'Design files', ask: 'Who can open the design files?', reply: 'They are under Shared.' };
  const key = (id: string) => sameOf(item(id))?.key;

  it('puts people together, and marks who asks for more', () => {
    for (const id of ['ada', 'alan', 'grace', 'lin']) put(id);
    save([], [{ ...files, ids: ['ada', 'alan', 'unknown'], more: ['grace'] }]);
    expect(key('ada')).toBeDefined();
    expect([key('alan'), key('grace'), key('lin')]).toEqual([key('ada'), key('ada'), undefined]);
    expect([sameOf(item('ada'))?.more, sameOf(item('grace'))?.more]).toEqual([0, 1]);
  });

  it('does not put one person, my own promises or one I left out together with others', () => {
    put('a', { people: 'Ada · #design' });
    put('b', { people: 'Ada · DM' });
    put('said:c');
    put('left', { same_ask: '{"alone":1}' });
    save([], [{ ...files, ids: ['a', 'b', 'said:c', 'left'] }]);
    expect(items().filter((r) => sameOf(r)?.key)).toEqual([]);
  });

  it('gives a later request the reply the others have, and says nothing was done that was not', () => {
    put('ada');
    put('alan');
    save([], [{ ...files, reply: 'I asked Lin to share them.', ids: ['ada', 'alan'] }]);
    expect(sameOf(item('ada'))?.reply).toBe('I will ask Lin to share them.');
    put('barbara');
    save([], [{ ...files, reply: 'Another reply', ids: ['ada', 'barbara'] }]);
    expect(sameOf(item('barbara'))).toEqual(sameOf(item('ada')));
  });
});

it('keeps what I told it when the thread is cleared out', () => {
  tell('t1', { about: 'Anything from Ada', when: 'at_once' });
  setMeta(db, 'told:work', '');
  expect(rulesOf(db, 'work')).toHaveLength(1);
});
