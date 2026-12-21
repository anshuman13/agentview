import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'bun:test';
import { dollars, type TurnTokens } from '../../../../shared/finance/prices.js';
import { Runs, WAITING, firstSentence, openTries, roundResult } from './runs.js';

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
});

describe('Runs tries', () => {
  const tries = [1, 2, 3].map((n) => ({ n, chatId: `c${n}`, sessionId: `s${n}`, branch: `tries/x-${n}` }));

  it('keeping a try drops the others and ends the run; send targets skip the dropped', () => {
    const runs = new Runs();
    const id = runs.start({ ...init, kind: 'tries', tries });
    const run = () => {
      const r = runs.get(id);
      if (!r) throw new Error('no run');
      return r;
    };
    expect(openTries(run()).map((t) => t.n)).toEqual([1, 2, 3]);
    runs.keep(id, 2);
    expect(openTries(run()).map((t) => t.n)).toEqual([2]);
    expect(runs.get(id)).toMatchObject({ state: 'done', why: 'kept try 2' });
  });
});
