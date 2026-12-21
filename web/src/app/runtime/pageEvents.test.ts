import { describe, expect, it } from 'bun:test';
import { mergeTail, prependPage } from './pageEvents';
import type { ChatEvent } from '../../../../shared/protocol';

const ev = (i: number, text = ''): ChatEvent => ({ id: `e${i}`, kind: 'user', text, at: i });
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => ev(from + i));

describe('mergeTail', () => {
  it('lets the init win on conflict and drops held events it lacks', () => {
    const held = [ev(1), ev(2), ev(3, 'old'), ev(4)];
    const m = mergeTail(held, 0, [ev(3, 'new'), ev(5)], 2);
    expect(m.events.map((e) => e.id)).toEqual(['e1', 'e2', 'e3', 'e5']);
    expect(m.events[2].kind === 'user' && m.events[2].text).toBe('new');
    expect(m.earlier).toBe(0);
  });
});

describe('prependPage', () => {
  it('prepends while the held events start at the asked id and drops the page after an init moved them', () => {
    expect(prependPage(range(5, 10), 'e5', range(0, 5), 0)?.events.map((e) => e.id)).toEqual(
      range(0, 10).map((e) => e.id),
    );
    expect(prependPage(range(0, 10), 'e5', range(0, 5), 0)).toBeNull();
  });
});
