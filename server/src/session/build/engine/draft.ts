import type { Build, Command, EngineTask, Needs, Say, Try } from './types.js';

// The copy of the state one event works on, with the commands it leads to.
export type Draft = { b: Build; at: number; commands: Command[] };

export const taskOf = (d: Draft, n: number) => d.b.tasks.find((t) => t.n === n);

export function note(d: Draft, did: string, why: string, task?: number) {
  const last = d.b.history.at(-1);
  if (last?.did === did && last.why === why && last.task === task) return;
  d.b.history.push({ at: d.at, ...(task !== undefined && { task }), did, why });
}

export const liveTry = (t: EngineTask) => {
  const last = t.tries.at(-1);
  return last && last.end === undefined ? last : undefined;
};

export function endTry(d: Draft, t: EngineTask, result: NonNullable<Try['result']>) {
  const live = liveTry(t);
  if (live) Object.assign(live, { end: d.at, result });
}

export function owe(d: Draft, t: EngineTask, from: Say['from'], text: string) {
  d.b.says++;
  t.owed.push({ id: d.b.says, from, text });
}

export function stopAgent(d: Draft, t: EngineTask) {
  const last = t.tries.at(-1);
  if (t.agent !== 'on' || !last) return;
  t.agent = 'stopping';
  d.commands.push({ kind: 'stop', task: t.n, try: last.n });
}

// The process is gone, so what it had not taken in goes to the next one.
export function agentGone(t: EngineTask) {
  t.agent = 'off';
  for (const s of t.owed) s.sent = false;
}

export function block(d: Draft, t: EngineTask, needs: Needs) {
  t.step = 'blocked';
  t.needs = needs;
  t.resume = t.waitUntil = undefined;
  note(d, `Task ${t.n} needs you`, needs.text, t.n);
  if (!d.b.auto) d.commands.push({ kind: 'needs_you', task: t.n, needs });
}

// A new word from you gives a task its chances back.
export function fresh(t: EngineTask) {
  t.nudged = false;
  t.stalls = t.retries = t.fails = t.lost = 0;
}
