import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { stubEnv, unstubAllEnvs } from '../../../../testing.js';
import { NO_PRICES, WORLD_UNIVERSE, type WorldQuote } from '../../../../shared/finance/world.js';

let home: string;
let world: typeof import('./world.js');
const dir = () => path.join(home, '.mekk', 'finance');
// Monday 30 Nov 2026, 23:00 UTC: past the NYSE close, and already 1 Dec in Asia.
const NOW = Date.UTC(2026, 10, 30, 23);
const DAY = 86_400_000;
const quote = (last: number | null): WorldQuote => ({ last, change: 1, priorClose: 100, at: NOW });

beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'world-'));
  stubEnv('HOME', home);
  world = await import('./world.js');
});

afterAll(() => {
  unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
});

beforeEach(() => fs.rmSync(dir(), { recursive: true, force: true }));

describe('world store', () => {
  it('resolves new keys and retries unavailable ones after a week', async () => {
    expect((await world.toResolve(NOW)).length).toBe(WORLD_UNIVERSE.length);
    const found = Object.fromEntries(
      WORLD_UNIVERSE.map((e) => [e.key, { status: 'ok' as const, conid: 1, exchange: e.exchange }]),
    );
    await world.saveResolved({ ...found, 'SXXP.STOXX': { status: 'unavailable', reason: 'IB has no contract' } }, NOW);
    expect(await world.toResolve(NOW + DAY)).toEqual([]);
    expect((await world.toResolve(NOW + 7 * DAY)).map((e) => e.key)).toEqual(['SXXP.STOXX']);
  });

  it('re-resolves a stored no-contract entry once the universe has its contract id', async () => {
    const found = Object.fromEntries(
      WORLD_UNIVERSE.map((e) => [e.key, { status: 'ok' as const, conid: 1, exchange: e.exchange }]),
    );
    await world.saveResolved({ ...found, 'SPX.CBOE': { status: 'unavailable', reason: 'IB has no contract' } }, NOW);
    expect((await world.toResolve(NOW + DAY)).map((e) => e.key)).toEqual(['SPX.CBOE']);
    await world.saveResolved(
      { 'SPX.CBOE': { status: 'unavailable', reason: 'IB returns no prices (market data subscription?)' } },
      NOW,
    );
    expect(await world.toResolve(NOW + DAY)).toEqual([]);
  });

  it('keeps old quotes on an empty sync and marks a key without prices or history unavailable after 3', async () => {
    await world.saveResolved(
      {
        XLK: { status: 'ok', conid: 4215230, exchange: 'ARCA' },
        'EQNR.OSE': { status: 'ok', conid: 12492456, exchange: 'OSE' },
      },
      NOW,
    );
    await world.saveWorldBars('EQNR.OSE', [{ day: '2026-11-27', close: 280 }]);
    await world.saveQuotes({ XLK: quote(250) }, NOW);
    await world.saveQuotes({ XLK: null, 'EQNR.OSE': quote(null) }, NOW + 1);
    await world.saveQuotes({ XLK: quote(null), 'EQNR.OSE': null }, NOW + 2);
    let w = await world.worldData();
    expect(w.quotes.XLK.last).toBe(250);
    expect(w.empty).toEqual({ XLK: 2, 'EQNR.OSE': 2 });
    expect(w.resolved.XLK.status).toBe('ok');
    await world.saveQuotes({ XLK: null, 'EQNR.OSE': null }, NOW + 3);
    w = await world.worldData();
    expect(w.resolved.XLK).toEqual({ status: 'unavailable', reason: NO_PRICES });
    expect(w.resolvedAt.XLK).toBe(NOW + 3);
    expect(w.resolved['EQNR.OSE'].status).toBe('ok');
    await world.saveQuotes({ 'EQNR.OSE': quote(281) }, NOW + 4);
    expect((await world.worldData()).empty).toEqual({ XLK: 3 });
  });
});
