import { expect, it } from 'bun:test';
import { claudeSession } from '../agent/claude/testSession.js';
import { historyFrom } from '../agent/claude/sessions/transcript.js';
import type { ChatEvent } from '../../../shared/protocol.js';
import { forgetStops, saveStop, stopsOf, withStops } from './stops.js';

type Line = Parameters<typeof historyFrom>[0][number];
const time = (at: number) => new Date(at).toISOString();
const line = (type: 'user' | 'assistant', uuid: string, text: string, at: number) =>
  ({ type, uuid, timestamp: time(at), message: { content: [{ type: 'text', text }] } }) as unknown as Line;
const marks = (events: ChatEvent[]) =>
  events.flatMap((e) => (e.kind === 'result' ? [e.stopped ? 'stopped' : 'ended'] : []));

// A second chat on the same session is what a restarted server opens.
function reopened(session: string, events: ChatEvent[]) {
  const s = claudeSession('/tmp/project', session);
  Object.assign(s.driver, { loadHistory: async () => ({ events, context: null, cache: null }) });
  return s;
}

it('a reply you stopped still says so after a restart', async () => {
  const s = claudeSession('/tmp/project', 'stop-1');
  Object.assign(s.driver, { q: { interrupt: async () => undefined } });
  s.sendPrompt('long task');
  (s.driver as unknown as { input: { clear(): void } }).input.clear();
  await s.stop();
  (s.driver as unknown as { handle(m: unknown): void }).handle({
    type: 'result',
    subtype: 'error_during_execution',
    uuid: 'r1',
    errors: [],
    total_cost_usd: 0,
    is_error: true,
  });
  const now = Date.now();
  const { events } = historyFrom([
    line('user', 'u0', 'before', now - 9000),
    line('assistant', 'a0', 'All of it.', now - 8000),
    line('user', 'u1', 'long task', now - 3000),
    line('assistant', 'a1', 'Half of', now - 2000),
    line('user', 'i1', '[Request interrupted by user]', now),
    line('user', 'u2', 'again', now + 5000),
    line('assistant', 'a2', 'All of it.', now + 6000),
  ]);
  expect(marks(events)).toEqual(['ended', 'ended', 'ended']);

  const again = reopened('stop-1', events);
  await again.loadHistory();
  expect(marks(again.state.events)).toEqual(['ended', 'stopped', 'ended']);
  expect(again.state.events.some((e) => e.kind === 'system')).toBe(false);

  // The transcript read again while the server runs keeps it too.
  again.replaceHistory({ events, context: null, cache: null });
  expect(marks(again.state.events)).toEqual(['ended', 'stopped', 'ended']);

  const other = reopened('stop-2', events);
  await other.loadHistory();
  expect(marks(other.state.events)).toEqual(['ended', 'ended', 'ended']);
});

it('a stop whose process had to be ended is remembered too', async () => {
  const s = claudeSession('/tmp/project', 'stop-3');
  Object.assign(s.driver, { q: { interrupt: async () => undefined } });
  s.sendPrompt('long task');
  (s.driver as unknown as { input: { clear(): void } }).input.clear();
  await s.stop();
  s.turn.exited();
  expect(marks(s.state.events)).toEqual(['stopped']);
  expect(stopsOf('stop-3')).toHaveLength(1);
});

const say = (id: string, at: number, parent?: string): ChatEvent => ({
  id,
  kind: 'assistant',
  text: id,
  streaming: false,
  at,
  ...(parent && { parent }),
});
const ask = (id: string, at: number): ChatEvent => ({ id, kind: 'user', text: id, at });
const end = (id: string, at: number): ChatEvent => ({ id, kind: 'result', text: 'done', isError: false, at });
const ids = (events: ChatEvent[]) => events.map((e) => e.id);

it('finds the turn by its id, also when all its times are when it started', () => {
  const events = [ask('u1', 10_000), end('t1:result', 10_000), ask('u2', 10_000), end('t2:result', 10_000)];
  expect(marks(withStops(events, [{ id: 't1:result', at: 10_900 }]))).toEqual(['stopped', 'ended']);
});

it('stands where you stopped when the agent woke up and went on in the same turn', () => {
  const events = [ask('u1', 1), say('a1', 2), say('late', 50, 'agent'), say('a2', 40), end('d', 40)];
  const marked = withStops(events, [{ id: 's', at: 10 }]);
  expect(ids(marked)).toEqual(['u1', 'a1', 'late', 's', 'a2', 'd']);
  expect(marks(marked)).toEqual(['stopped', 'ended']);
});

it('leaves a history that starts after the stop as it is', () => {
  const events = [ask('u1', 100), end('d', 110)];
  expect(withStops(events, [{ id: 's', at: 10 }])).toEqual(events);
});

it('goes with the chat', () => {
  saveStop('gone', { id: 's', at: 1 });
  forgetStops(['gone']);
  expect(stopsOf('gone')).toEqual([]);
});
