import { describe, expect, it } from 'bun:test';
import cases from '../fixtures/needs-you.json';
import { needsState, needsYou, nextWaiting, type NeedsRow, type NeedsState } from './needsYou';

type Case = {
  name: string;
  chats: NeedsRow[];
  expected: [string, NeedsState][];
  states?: Record<string, NeedsState>;
  next?: Record<string, string | null>;
};

describe('needsYou', () => {
  for (const c of cases as unknown as Case[])
    it(c.name, () => {
      expect(needsYou(c.chats).map((r) => [r.chat.id, r.state])).toEqual(c.expected);
      expect(needsYou([...c.chats].reverse()).map((r) => [r.chat.id, r.state])).toEqual(c.expected);
      for (const chat of c.chats) if (c.states && chat.id in c.states) expect(needsState(chat)).toBe(c.states[chat.id]);
      for (const [here, next] of Object.entries(c.next ?? {}))
        expect(nextWaiting(c.chats, here)?.id ?? null).toBe(next);
    });
});
