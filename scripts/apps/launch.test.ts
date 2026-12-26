import { afterEach, expect, test } from 'bun:test';
import { options, stopAll } from './launch';
import { isAlive, type Proc, procOf, start } from './processes';

const made: Proc[] = [];
function sleeper(): Proc {
  const proc = start(['sleep', '60'], '/dev/null');
  made.push(proc);
  return proc;
}
afterEach(() => {
  for (const proc of made.splice(0)) if (isAlive(proc)) process.kill(proc.pid);
});

const ports = { port: 50_123, mac: 50_125, phone: 50_126 };

test('stop ends what this worktree started and nothing else', async () => {
  const [stub, mac, other, taken] = [sleeper(), sleeper(), sleeper(), sleeper()];
  const said = await stopAll({
    stub: { ...stub, ...ports },
    mac: { ...mac, bridge: 50_124 },
    // Its emulator is gone, and another program has the process id now.
    emulator: { pid: taken.pid, started: 'Mon Jan 1 00:00:00 2024', port: 5556 },
  });
  expect(said).toBe(`stopped stub (pid ${stub.pid}), mac (pid ${mac.pid})`);
  expect([stub, mac, other, taken].map(isAlive)).toEqual([false, false, true, true]);
  expect(await stopAll({ stub: { ...stub, ...ports } })).toBe('nothing was running');
});

test('a process that ended is not alive', () => {
  const proc = sleeper();
  expect(isAlive(proc)).toBe(true);
  expect(isAlive({ ...proc, started: '' })).toBe(false);
  expect(procOf(2 ** 30).started).toBe('');
  expect(isAlive(procOf(2 ** 30))).toBe(false);
});

test('launch starts both apps out of sight unless it is told otherwise', () => {
  expect(options([])).toMatchObject({ show: false, mac: true, phone: true });
  expect(options(['tasks', '--mac', '--show'])).toMatchObject({
    start: { page: 'tasks' },
    show: true,
    mac: true,
    phone: false,
  });
});
