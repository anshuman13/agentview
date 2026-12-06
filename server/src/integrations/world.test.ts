import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { stubEnv, unstubAllEnvs } from '../../../testing.js';
import { NO_PRICES, WORLD_UNIVERSE, type WorldQuote } from '../../../shared/finance/world.js';

let home: string;
let world: typeof import('./world.js');
const dir = () => path.join(home, '.agentview', 'finance');
const file = () => JSON.parse(fs.readFileSync(path.join(dir(), 'world.json'), 'utf8'));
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
  it('starts empty and keeps the WorldState shape in world.json', async () => {
    expect(await world.worldData()).toEqual({
      resolved: {},
      quotes: {},
      historyFrom: {},
      opened: [],
      regions: {},
      resolvedAt: {},
      empty: {},
    });
    await world.saveResolved({ 'SPX.CBOE': { status: 'ok', conid: 416904, exchange: 'CBOE' } }, NOW);
    expect(Object.keys(file()).sort()).toEqual([
      'empty',
      'historyFrom',
      'opened',
      'quotes',
      'regions',
      'resolved',
      'resolvedAt',
    ]);
  });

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

  it('appends closes without duplicate days and sets historyFrom once', async () => {
    await world.saveBackfill(
      'SPX.CBOE',
      [
        { day: '2016-12-01', close: 2190 },
        { day: '2026-11-27', close: 6800 },
      ],
      NOW,
    );
    await world.saveWorldBars('SPX.CBOE', [
      { day: '2026-11-27', close: 6810 },
      { day: '2026-11-30', close: 6850 },
    ]);
    await world.saveBackfill('SPX.CBOE', [{ day: '2020-01-02', close: 3250 }], NOW);
    const bars = JSON.parse(fs.readFileSync(path.join(dir(), 'history', 'SPX.CBOE.json'), 'utf8'));
    expect(bars.map((b: { day: string }) => b.day)).toEqual(['2016-12-01', '2020-01-02', '2026-11-27', '2026-11-30']);
    expect(bars[2].close).toBe(6810);
    expect((await world.worldData()).historyFrom['SPX.CBOE']).toBe('2016-12-01');
    await world.saveBackfill('EWT', [], NOW);
    expect((await world.worldData()).historyFrom.EWT).toBe('2026-11-30');
  });

  it('records region syncs and failed tries per region day', async () => {
    await world.regionFailed('asia', 'timeout', NOW);
    await world.regionFailed('asia', 'timeout again', NOW + 30 * 60_000);
    expect((await world.worldData()).regions.asia).toEqual({
      tryDay: '2026-12-01',
      tries: 2,
      lastTry: NOW + 30 * 60_000,
      error: 'timeout again',
    });
    await world.regionFailed('asia', 'next day', NOW + DAY);
    expect((await world.worldData()).regions.asia).toMatchObject({ tryDay: '2026-12-02', tries: 1 });
    await world.regionSynced('americas', NOW);
    await world.regionSynced('asia', NOW + DAY);
    const w = await world.worldData();
    expect(w.regions).toEqual({ americas: { synced: '2026-11-30' }, asia: { synced: '2026-12-02' } });
  });

  it('records and clears the store error', async () => {
    await world.recordWorldError('backfill failed', NOW);
    expect((await world.worldData()).error).toEqual({ message: 'backfill failed', at: NOW });
    await world.recordWorldError(null, NOW);
    expect('error' in (await world.worldData())).toBe(false);
  });

  it('keeps each opened instrument once, newest first, and lists the last 10', async () => {
    for (let i = 0; i < 12; i++)
      await world.addOpened({ key: `S${i}`, conid: i, secType: 'STK', quote: 'SMART' }, NOW + i);
    await world.addOpened({ key: 'S0', conid: 0, secType: 'STK', quote: 'SMART' }, NOW + 20);
    const list = await world.openedList();
    expect(list.length).toBe(10);
    expect(list.slice(0, 2).map((o) => [o.key, o.at])).toEqual([
      ['S0', NOW + 20],
      ['S11', NOW + 11],
    ]);
    expect((await world.worldData()).opened.length).toBe(12);
  });

  it('builds the Markets payload from world.json and the history files', async () => {
    await world.saveResolved({ XLK: { status: 'ok', conid: 4215230, exchange: 'ARCA' } }, NOW);
    await world.saveQuotes({ XLK: { last: 250, change: 5, priorClose: 245, at: NOW } }, NOW);
    await world.saveWorldBars('XLK', [{ day: '2026-11-27', close: 245 }]);
    const view = await world.worldPayload(NOW);
    const row = view.sectors.rows.find((r) => r.key === 'XLK');
    expect(row).toMatchObject({ status: 'ok', last: 250 });
    expect(row?.changes.day).toBe(2.04);
    expect(row?.spark.closes.length).toBeGreaterThan(0);
  });
});
