import { beforeEach, expect, it, vi } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ChatRun } from '../../../../shared/protocol.js';
import { drawsBattery } from '../../integrations/battery.js';
import { Awake } from './awake.js';
import { Night, quietTurns } from './night.js';

const NOON = Date.now();
const LATER = NOON + 3_600_000;
const run = (p: Partial<ChatRun> = {}) =>
  ({
    id: 'b',
    kind: 'build',
    chatId: 'c',
    state: 'running',
    endedAt: null,
    engine: true,
    until: LATER,
    ...p,
  }) as ChatRun;

let file = '';
beforeEach(() => {
  file = path.join(mkdtempSync(path.join(tmpdir(), 'night-')), 'held.json');
});
const still = () => ({ keep: vi.fn() }) as unknown as Awake;

it('holds what a night build says until its stop time, and then tells it once', () => {
  const b = run();
  const tell = vi.fn();
  const night = new Night(file, still());
  night.start(() => [b], tell);
  expect(night.hold(b)).toBe(true);
  expect(night.hold(b, true)).toBe(true);
  expect(night.hold(b)).toBe(true);
  // It ended at night, and that waits too.
  b.state = 'done';
  night.check();
  expect(tell).not.toHaveBeenCalled();
  b.until = Date.now() - 1;
  night.check();
  night.check();
  expect(tell.mock.calls).toEqual([[b, true]]);
  expect(night.hold(b)).toBe(false);
});

it('holds nothing of a build without a stop time, a job or no run', () => {
  const night = new Night(file, still());
  for (const r of [run({ until: null }), run({ until: NOON - 1 }), run({ kind: 'job' }), undefined])
    expect(night.hold(r)).toBe(false);
});

it('still knows after a restart what waits, and tells it when you take the stop time away', () => {
  const b = run();
  new Night(file, still()).hold(b);
  const tell = vi.fn();
  const night = new Night(file, still());
  night.start(() => [b], tell);
  expect(tell).not.toHaveBeenCalled();
  b.until = null;
  night.check();
  expect(tell.mock.calls).toEqual([[b, false]]);
});

it('keeps the turns of a build in the chat itself quiet, also after it has ended', () => {
  const own = run({ engine: undefined });
  expect(quietTurns([run(), own], 'c')).toBe(own);
  expect(quietTurns([run()], 'c')).toBeUndefined();
  expect(quietTurns([{ ...own, state: 'done', endedAt: NOON }], 'c')).toBeDefined();
  expect(quietTurns([own], 'c', LATER)).toBeUndefined();
});

it.if(process.platform === 'darwin')('keeps the Mac awake until the night build ends, also past its stop time', () => {
  const kill = vi.fn();
  const hold = vi.fn(() => ({ exited: new Promise<void>(() => undefined), kill }));
  const b = run({ until: null });
  const night = new Night(file, new Awake(hold));
  night.start(() => [b], vi.fn());
  expect(hold).not.toHaveBeenCalled();
  b.until = NOON - 1;
  night.check();
  night.check();
  expect([hold.mock.calls.length, kill.mock.calls.length]).toEqual([1, 0]);
  b.state = 'done';
  night.check();
  expect(kill).toHaveBeenCalledTimes(1);
});

it('reads from pmset whether the Mac runs on its battery', () => {
  expect(drawsBattery("Now drawing from 'Battery Power'\n -InternalBattery-0 80%; discharging")).toBe(true);
  expect(drawsBattery("Now drawing from 'AC Power'\n -InternalBattery-0 80%; charging")).toBe(false);
});
