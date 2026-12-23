import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'bun:test';
import { dollars, type TurnTokens } from '../../../../shared/usage/prices.js';
import { Runs, WAITING, firstSentence, roundResult } from './runs.js';

const usd = (n: number): TurnTokens => ({
  model: 'gpt-6-luna',
  input: 0,
  cachedInput: 0,
  cacheWrite: 0,
  output: n * 2e6,
  reasoning: 0,
});

const dir = mkdtempSync(path.join(os.tmpdir(), 'runs-'));
afterEach(() => rmSync(path.join(dir, 'runs.json'), { force: true }));

const init = { kind: 'job', sessionId: 's', chatId: 'c', title: 't', what: 'w' } as const;

describe('roundResult', () => {
  it('takes the ROUND line, and without one reports progress with the first sentence', () => {
    expect(roundResult('Done.\nROUND: blocked needs a token')).toEqual({ outcome: 'blocked', line: 'needs a token' });
    expect(roundResult('Fixed the test. Then ran the rest.')).toEqual({ outcome: 'progress', line: 'Fixed the test.' });
    expect(firstSentence(`${'a'.repeat(200)}. b`)).toHaveLength(120);
  });

  it('a failed turn is failed, whatever the line says', () => {
    expect(roundResult('Turn ended: error_during_execution\nROUND: progress x', { failed: true })).toEqual({
      outcome: 'failed',
      line: 'x',
    });
  });
});

describe('Runs needsYou', () => {
  const round = (n: number, outcome: 'blocked' | 'progress') => ({ n, outcome, line: '' });

  it('is set by a blocked or question round and cleared by a later round or a user message', () => {
    const runs = new Runs();
    const id = runs.start(init);
    runs.addRound(id, round(1, 'blocked'));
    expect(runs.get(id)?.needsYou).toBe(true);
    runs.addRound(id, round(2, 'progress'));
    expect(runs.get(id)?.needsYou).toBe(false);
    runs.addRound(id, round(3, 'blocked'));
    runs.answer('c');
    expect(runs.get(id)?.needsYou).toBe(false);
  });

  it('a user message starts a blocked build at once but leaves one waiting for spec approval', () => {
    const runs = new Runs();
    const blocked = runs.start({ ...init, kind: 'build' });
    runs.update(blocked, { state: 'paused', why: 'Needs you: a task is blocked' });
    runs.answer('c');
    expect(runs.get(blocked)).toMatchObject({ state: 'running', why: '' });
    runs.update(blocked, { state: 'paused', why: 'Approve the spec: Build all' });
    runs.answer('c');
    expect(runs.get(blocked)?.state).toBe('paused');
  });
});

describe('Runs', () => {
  it('keeps active runs, the latest 100 ended ones and the last 50 rounds of each in the file', () => {
    const file = path.join(dir, 'runs.json');
    const runs = new Runs(file);
    const keep = runs.start(init);
    for (let n = 1; n <= 60; n++) runs.addRound(keep, { n, outcome: 'progress', line: `r${n}`, tokens: usd(0.5) });
    for (let i = 0; i < 105; i++) runs.end(runs.start(init), `ended ${i}`);
    runs.flush();
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    expect(saved).toHaveLength(101);
    expect(saved.filter((r: { state: string }) => r.state === 'done')).toHaveLength(100);
    const active = new Runs(file).get(keep);
    if (!active) throw new Error('the active run was dropped');
    expect(active.rounds).toHaveLength(50);
    expect(active.rounds[0].n).toBe(11);
    expect(dollars(active.tokens)).toBeCloseTo(30);
    expect(runs.list()).toHaveLength(101);
  });

  it('runs a run again after a restart that dropped the permission it waited on', () => {
    const file = path.join(dir, 'runs.json');
    const runs = new Runs(file);
    const id = runs.start(init);
    runs.update(id, { state: 'paused', why: WAITING });
    runs.flush();
    expect(new Runs(file).get(id)).toMatchObject({ state: 'running', why: '', needsYou: false });
  });

  it('tells once each time a run stops for you', () => {
    const told: string[] = [];
    const runs = new Runs(null, undefined, undefined, (r) => told.push(r.why));
    const id = runs.start(init);
    runs.update(id, { state: 'paused', why: WAITING });
    runs.update(id, { round: 2 });
    expect(told).toEqual([WAITING]);
    runs.update(id, { state: 'running', why: '' });
    runs.update(id, { state: 'paused', why: WAITING });
    expect(told).toEqual([WAITING, WAITING]);
  });
});

it('keeps a build on the engine out of what a chat does with its own build', () => {
  const runs = new Runs();
  const build = { kind: 'build', engine: true, title: 't', what: 'w', startedAt: 1, endedAt: null } as const;
  const state = { state: 'running', why: '', nextAt: null, round: 0, max: 0, rounds: [], asked: true } as const;
  runs.show({ ...build, ...state, id: 'b', rounds: [] }, { chatId: 'c', sessionId: 's' });
  runs.answer('c');
  runs.endExcept([], 'Mekk restarted');
  expect(runs.buildFor('c')).toBeUndefined();
  expect(runs.activeFor('c')).toMatchObject({ id: 'b', needsYou: true, state: 'running' });
});
