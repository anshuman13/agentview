import { afterAll, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ServerMessage, ServerState } from '../../../shared/protocol.js';
import { Approvals } from './approvals.js';
import { LaterStore } from './later.js';

const HOUR = 60 * 60_000;
const dir = mkdtempSync(path.join(tmpdir(), 'later-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let file = '';
let n = 0;
beforeEach(() => {
  file = path.join(dir, `${++n}.json`);
});

// A chat as the host has it after a start: its session, and what is on disk.
function host(sessionId = 's1') {
  const state = { pending: [], session: { sessionId } } as unknown as ServerState;
  const sent: ServerMessage[] = [];
  const a = new Approvals(state, (m) => sent.push(m), new LaterStore(file));
  const ask = (command = 'bun test') => {
    const decision = a.ask('Bash', { command }, { signal: new AbortController().signal });
    return { decision, id: state.pending.at(-1)?.id ?? '' };
  };
  // The messages that ring: a request that is not put off.
  const rings = () => sent.filter((m) => m.type === 'pending' && !m.request.until).length;
  return { a, state, sent, ask, rings };
}

describe('a request you put off', () => {
  it('stays put off when its chat asks the same again after a restart, and rings once when the time comes', () => {
    const until = Date.now() + HOUR;
    const before = host();
    before.a.later(before.ask().id, until);

    const after = host();
    after.ask();
    after.ask('ls');
    expect(after.state.pending.map((p) => p.until)).toEqual([until, undefined]);
    expect(after.rings()).toBe(1);
    after.a.wake(until - 1);
    expect(after.rings()).toBe(1);
    after.a.wake(until);
    after.a.wake(until + 5000);
    expect(after.rings()).toBe(2);
    // Back in its place, before the newer one.
    expect(after.state.pending.map((p) => [p.kind === 'permission' && p.input.command, p.until])).toEqual([
      ['bun test', undefined],
      ['ls', undefined],
    ]);
    const again = host();
    again.ask();
    expect(again.state.pending[0].until).toBeUndefined();
  });

  it('is over with an answer, also for the same question later on', async () => {
    const { a, state, ask } = host();
    const { id, decision } = ask();
    a.later(id, Date.now() + HOUR);
    a.answerPermission(id, true);
    expect(await decision).toMatchObject({ behavior: 'allow' });
    expect(state.pending).toEqual([]);
    ask();
    expect(state.pending[0].until).toBeUndefined();
    const other = host();
    other.ask();
    expect(other.state.pending[0].until).toBeUndefined();
  });

  it('is only that of its own chat', () => {
    const one = host();
    one.a.later(one.ask().id, Date.now() + HOUR);
    const two = host('s2');
    two.ask();
    expect(two.state.pending[0].until).toBeUndefined();
  });

  it('takes no time that has passed or that the build does not reach', () => {
    const { a, state, ask } = host();
    a.deadline = () => Date.now() + HOUR;
    const { id } = ask();
    expect(state.pending[0].deadline).toBeGreaterThan(Date.now());
    expect(() => a.later(id, Date.now() - 1)).toThrow('This time has passed');
    expect(() => a.later(id, Number.NaN)).toThrow('This time has passed');
    expect(() => a.later(id, Date.now() + 2 * HOUR)).toThrow('The build stops before then');
    expect(state.pending[0].until).toBeUndefined();
  });

  it('of a build task is put off in the chat, comes back there once and is answered there', async () => {
    const task = host('task');
    const chat = host('chat');
    const { id, decision } = task.ask();
    const [asked] = task.state.pending;
    chat.a.share({ ...asked, id }, task.a);
    // As the host passes on what the task's session says.
    const pass = () => {
      const m = task.sent.at(-1);
      if (m?.type === 'pending') chat.a.share({ ...m.request }, task.a);
    };
    const until = Date.now() + HOUR;
    chat.a.later(id, until);
    pass();
    expect(chat.state.pending[0].until).toBe(until);
    chat.a.wake(until);
    expect(chat.rings()).toBe(1);
    task.a.wake(until);
    pass();
    pass();
    expect(chat.rings()).toBe(2);
    chat.a.answerPermission(id, true);
    expect(await decision).toMatchObject({ behavior: 'allow' });
  });
});
