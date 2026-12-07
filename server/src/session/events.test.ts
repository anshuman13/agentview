import { expect, test } from 'bun:test';
import type { ChatEvent } from '../../../shared/protocol.js';
import { MAX_EVENTS, trimHistory } from './events.js';

const ev = (i: number): ChatEvent => ({ id: `e${i}`, kind: 'system', text: `event ${i}`, at: i });

test('the note on a chat trimmed twice counts every hidden event', () => {
  let events: ChatEvent[] = [];
  for (let i = 0; i < 4002; i++) {
    events.push(ev(i));
    if (events.length > MAX_EVENTS + 500) events = trimHistory(events);
  }
  expect(events.length).toBe(3002);
  expect(events[0].kind === 'system' && events[0].text).toBe('1001 older events are not shown');
  expect(events[1].id).toBe('e1001');
});
