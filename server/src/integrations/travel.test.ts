import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'bun:test';
import { stubEnv, unstubAllEnvs } from '../../../testing.js';
import type { ReceiptFields } from '../../../shared/finance/travel.js';

let home: string;
let travel: typeof import('./travel.js');
let reading: () => Promise<ReceiptFields> = async () => ({});

// Bun keeps a module mock for every later test file, so the real module goes back after this one. A file that first
// imports it later can still get this mock, so the mock also hands every call to the real module once this file ends.
const realModule = { ...(await import('../agent/claude/stream/receipts.js')) };
let mocked = true;
afterAll(() => {
  mocked = false;
  vi.mock('../agent/claude/stream/receipts.js', () => realModule);
});
const fake = {
  findTrips: async () => [],
  readable: (mime: string) => mime.startsWith('image/') || mime === 'application/pdf',
  readReceipt: () => reading(),
};
vi.mock('../agent/claude/stream/receipts.js', () => ({
  findTrips: (...a: Parameters<typeof realModule.findTrips>) =>
    mocked ? fake.findTrips() : realModule.findTrips(...a),
  readable: (mime: string) => (mocked ? fake.readable(mime) : realModule.readable(mime)),
  readReceipt: (...a: Parameters<typeof realModule.readReceipt>) =>
    mocked ? fake.readReceipt() : realModule.readReceipt(...a),
}));

const upload = (tripId = '') =>
  travel.addReceipt(new Request('http://x', { method: 'POST', body: new Uint8Array([1, 2, 3]) }), tripId, 'taxi.jpg');
const filesDir = () => path.join(home, '.agentview', 'travel', 'files');
const leftovers = () => (fs.existsSync(filesDir()) ? fs.readdirSync(filesDir()) : []);
const newTrip = async (body: Record<string, unknown>) => {
  const trip = await travel.saveTrip(body);
  if (!trip) throw new Error('saveTrip returned no trip');
  return trip;
};

beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'travel-'));
  stubEnv('HOME', home);
  travel = await import('./travel.js');
});

afterAll(() => {
  unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
});

beforeEach(async () => {
  reading = async () => ({});
  for (const t of (await travel.travelData()).trips) await travel.deleteTrip(t.id);
  for (const f of leftovers()) fs.rmSync(path.join(filesDir(), f));
});

describe('addReceipt', () => {
  it('files an auto-added receipt under the trip that covers its date', async () => {
    const other = await newTrip({ name: 'Other', from: '2026-05-01', to: '2026-05-03' });
    const lyon = await newTrip({ name: 'Lyon', from: '2026-03-09', to: '2026-03-12' });
    reading = async () => ({ merchant: 'Taxi Lyon', amount: 40, currency: 'EUR', date: '2026-03-10' });
    const r = await upload();
    expect(r.tripId).toBe(lyon.id);
    expect(r.tripId).not.toBe(other.id);
    expect([r.read, r.merchant]).toEqual(['done', 'Taxi Lyon']);
    expect((await travel.travelData()).receipts.map((x) => x.id)).toEqual([r.id]);
  });

  it('still files a receipt whose read failed and keeps its file', async () => {
    const trip = await newTrip({ name: 'Lyon', from: '2026-03-09', to: '2026-03-12' });
    reading = async () => {
      throw new Error('timed out');
    };
    const r = await upload();
    expect([r.tripId, r.read]).toEqual([trip.id, 'failed']);
    expect(leftovers()).toEqual([r.file]);
  });

  it('refuses an auto-added receipt without trips and leaves no file', async () => {
    await expect(upload()).rejects.toThrow('Add a trip first');
    expect(leftovers()).toEqual([]);
  });

  it('refuses an unknown trip id', async () => {
    await travel.saveTrip({ name: 'Lyon', from: '2026-03-09', to: '2026-03-12' });
    await expect(upload('nope')).rejects.toMatchObject({ status: 404 });
  });
});

describe('updateReceipt', () => {
  it('saves NOK for an amount typed without a currency and keeps a given one', async () => {
    const trip = await newTrip({ name: 'Lyon', from: '2026-03-09', to: '2026-03-12' });
    const r = await upload(trip.id);
    expect((await travel.updateReceipt({ id: r.id, amount: '1200', currency: '' }))?.currency).toBe('NOK');
    expect((await travel.updateReceipt({ id: r.id, amount: '40', currency: 'eur' }))?.currency).toBe('EUR');
    expect((await travel.updateReceipt({ id: r.id, amount: '', currency: '' }))?.currency).toBe('');
  });
});

describe('setCheck', () => {
  it('flips one item, keeps items added after the page loaded and leaves edited unset', async () => {
    const trip = await newTrip({ name: 'Lyon', from: '2026-03-09', to: '2026-03-12' });
    await travel.updateTrip(trip.id, () => ({
      checklist: [
        { id: 'a', text: 'Deck', done: false },
        { id: 'b', text: 'Check in', done: false },
      ],
    }));
    await travel.updateTrip(trip.id, (t) => ({
      checklist: [...(t.checklist ?? []), { id: 'c', text: 'Taxi', done: false }],
    }));
    await travel.setCheck({ trip: trip.id, id: 'a', done: true });
    const saved = (await travel.travelData()).trips.find((t) => t.id === trip.id);
    expect(saved?.checklist?.map((c) => [c.id, c.done])).toEqual([
      ['a', true],
      ['b', false],
      ['c', false],
    ]);
    expect(saved).toBeDefined();
    expect(saved?.edited).toBeUndefined();
  });

  it('answers 404 for an unknown trip or item', async () => {
    const trip = await newTrip({ name: 'Lyon', from: '', to: '' });
    await expect(travel.setCheck({ trip: 'nope', id: 'a', done: true })).rejects.toMatchObject({ status: 404 });
    await expect(travel.setCheck({ trip: trip.id, id: 'a', done: true })).rejects.toMatchObject({ status: 404 });
  });
});

describe('setHome', () => {
  it('collapses whitespace, cuts to 200 and clears with a non-string', async () => {
    expect(await travel.setHome('  Example street 1,\n  City ')).toEqual({ home: 'Example street 1, City' });
    expect((await travel.setHome('x'.repeat(300))).home).toHaveLength(200);
    expect((await travel.travelData()).home).toHaveLength(200);
    expect(await travel.setHome(5)).toEqual({ home: '' });
  });
});

describe('deleteTrip', () => {
  it('moves the trip receipts to the travel trash instead of deleting them', async () => {
    const trip = await newTrip({ name: 'Bergen', from: '2026-11-01', to: '2026-11-03' });
    await upload(trip.id);
    const [file] = leftovers();
    await travel.deleteTrip(trip.id);
    expect(leftovers()).toEqual([]);
    expect(fs.readdirSync(path.join(home, '.agentview', 'travel', 'trash'))).toContain(file);
  });
});
