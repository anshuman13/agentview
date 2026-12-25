import { describe, expect, it } from 'bun:test';
import type { ChatEvent } from '../../../shared/protocol.js';
import cases from '../../../shared/fixtures/chat-find.json' with { type: 'json' };
import { MAX_EVENTS, trimHistory } from '../session/events.js';
import { daysOf, findIn, pageAfter, pageAround } from '../session/find.js';
import type { AgentSession } from '../session/session.js';
import { eventsAfter, eventsAround, wholeChat } from './find.js';

const HOUR = 3_600_000;
const said = (i: number, text = `message ${i}`): ChatEvent =>
  i % 2
    ? { id: `m${i}`, kind: 'assistant', text, streaming: false, at: i * HOUR }
    : { id: `m${i}`, kind: 'user', text, at: i * HOUR };
const step = (i: number, n: number): ChatEvent => ({
  id: `m${i}s${n}`,
  kind: 'thinking',
  text: 'battery',
  at: i * HOUR + n,
});
const chatOf = (events: ChatEvent[]) =>
  ({ state: { events, session: { sessionId: 's1' } } }) as unknown as AgentSession;

describe('find in the whole chat', () => {
  it('finds a word of the first of 2,000 messages within a second and loads only the part around it', async () => {
    // With the steps between them there are more events than a running chat holds.
    const all = Array.from({ length: 2000 }, (_, i) => [
      said(i, i ? undefined : 'Is a battery check 40?'),
      step(i, 1),
      step(i, 2),
    ]).flat();
    const chat = chatOf(trimHistory([...all]));
    expect(chat.state.events.length).toBe(MAX_EVENTS + 1);
    const from = performance.now();
    const whole = await wholeChat(chat, async () => all);
    const hits = findIn(whole, 'Battery');
    const page = await eventsAround(chat, hits[0].id);
    expect(performance.now() - from).toBeLessThan(1000);
    expect(hits).toEqual([{ id: 'm0', who: 'user', text: 'Is a battery check 40?', at: 0 }]);
    expect(whole.map((e) => e.id)).toEqual(all.map((e) => e.id));
    expect(page.events).toHaveLength(150);
    expect(page.events[0].id).toBe('m0');
    expect(page).toMatchObject({ earlier: 0, later: 5850 });
    const next = await eventsAfter(chat, page.events[149].id);
    expect(next).toMatchObject({ earlier: 150, later: 5700 });
    expect(next.events[0].id).toBe('m50');
  });

  it('says that the older messages could not be read, and reads them again when asked', async () => {
    const all = Array.from({ length: MAX_EVENTS + 10 }, (_, i) => said(i));
    const chat = chatOf(trimHistory([...all]));
    await expect(wholeChat(chat, async () => null)).rejects.toThrow('could not be read');
    expect(await wholeChat(chat, async () => all)).toHaveLength(all.length);
  });

  it('matches as both apps do', () => {
    for (const c of cases.filter((c) => c.at === undefined))
      expect(findIn(c.events as ChatEvent[], c.query).map((h) => h.id)).toEqual(c.expected);
    expect(findIn([said(1, 'a')], 'a')).toEqual([]);
    const long = said(1, `${'word '.repeat(60)}**battery** check`);
    expect(findIn([long], 'battery')[0].text).toBe('…word word word battery check');
  });

  it('keeps a page inside the chat', () => {
    const all = Array.from({ length: 200 }, (_, i) => said(i));
    expect(pageAround(all, 'm100')).toMatchObject({ earlier: 25, later: 25 });
    expect(pageAround(all, 'm199')).toMatchObject({ earlier: 124, later: 0 });
    expect(pageAfter(all, 'm199')).toEqual({ events: [], earlier: 200, later: 0 });
    expect(() => pageAround(all, 'gone')).toThrow();
  });
});

it('lists the first message of each day in your time zone, newest first', () => {
  const at = (id: string, t: string): ChatEvent => ({ id, kind: 'user', text: 'hi', at: Date.parse(t) });
  const events = [
    at('a', '2026-12-21T10:00:00Z'),
    at('b', '2026-12-21T23:30:00Z'),
    at('c', '2026-12-22T09:00:00Z'),
    { ...at('d', '2026-12-23T09:00:00Z'), queued: true } as ChatEvent,
  ];
  expect(daysOf(events, 'UTC').map((d) => d.id)).toEqual(['c', 'a']);
  expect(daysOf(events, 'Europe/Oslo').map((d) => d.id)).toEqual(['b', 'a']);
  expect(daysOf(events, 'Nowhere')).toHaveLength(2);
});
