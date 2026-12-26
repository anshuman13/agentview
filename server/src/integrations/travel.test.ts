import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'bun:test';
import { stubEnv, unstubAllEnvs } from '../../../testing.js';
import type { ReceiptFields } from '../../../shared/travel/travel.js';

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
const filesDir = () => path.join(home, '.mekk', 'travel', 'files');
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

  it('refuses an auto-added receipt without trips and leaves no file', async () => {
    await expect(upload()).rejects.toThrow('Add a trip first');
    expect(leftovers()).toEqual([]);
  });
});

describe('a receipt edited while it is read', () => {
  const edited = async (found: () => Promise<ReceiptFields>) => {
    const trip = await newTrip({ name: 'Lyon', from: '2026-03-09', to: '2026-03-12' });
    const gate = Promise.withResolvers<void>();
    reading = () => gate.promise.then(found);
    const { id } = await upload(trip.id);
    await travel.updateReceipt({ id, merchant: 'Taxi', amount: '12' });
    gate.resolve();
    for (;;) {
      const r = (await travel.travelData()).receipts.find((x) => x.id === id);
      if (r?.read !== 'pending') return r;
      await Bun.sleep(1);
    }
  };

  it('keeps what was typed and fills in the rest', async () => {
    const r = await edited(async () => ({ merchant: 'Taxi Lyon AS', amount: 40, currency: 'EUR', date: '2026-03-10' }));
    expect(r).toMatchObject({ merchant: 'Taxi', amount: 12, currency: 'EUR', date: '2026-03-10', read: 'done' });
  });

  it('gives an amount without a currency the usual one when the file cannot be read', async () => {
    const r = await edited(() => Promise.reject(new Error('no')));
    expect(r).toMatchObject({ merchant: 'Taxi', amount: 12, currency: 'NOK', read: 'failed' });
  });
});

describe('two devices save one trip', () => {
  const now = async (id: string) => {
    const trip = (await travel.travelData()).trips.find((t) => t.id === id);
    if (!trip) throw new Error('no trip');
    return trip;
  };
  const planned = async () => {
    const { id } = await newTrip({ name: 'Lyon', from: '2026-03-09', to: '2026-03-12' });
    await travel.savePlanItem({ trip: id, item: { day: '2026-03-09', title: 'Train' } });
    await travel.savePlanItem({ trip: id, item: { day: '2026-03-10', title: 'Dinner' } });
    return now(id);
  };

  it('keeps both of two parts saved at once', async () => {
    const { id, plan = [] } = await planned();
    await Promise.all([
      travel.savePlanItem({ trip: id, item: { ...plan[0], title: 'Early train' } }),
      travel.savePlanItem({ trip: id, item: { ...plan[1], place: 'Old town' } }),
      travel.saveTrip({ id, name: 'Lyon talk' }),
      travel.saveTrip({ id, from: '2026-03-08', to: '2026-03-12' }),
      travel.saveTrip({ id, notes: 'Code 123', was: '' }),
    ]);
    const t = await now(id);
    expect(t.plan?.map((i) => [i.id, i.title, i.place])).toEqual([
      [plan[0].id, 'Early train', ''],
      [plan[1].id, 'Dinner', 'Old town'],
    ]);
    expect([t.name, t.from, t.to, t.notes]).toEqual(['Lyon talk', '2026-03-08', '2026-03-12', 'Code 123']);
  });

  it('brings an item that was taken out back only when asked', async () => {
    const { id, plan = [] } = await planned();
    const item = { ...plan[0], title: 'Early train' };
    await travel.savePlanItem({ trip: id, remove: item.id });
    expect(await travel.savePlanItem({ trip: id, item })).toEqual({ gone: true });
    expect((await now(id)).plan).toHaveLength(1);
    expect(await travel.savePlanItem({ trip: id, item, again: true })).toEqual({ gone: false });
    expect((await now(id)).plan?.[0]).toEqual(item);
  });

  it('answers with the other note when it changed since', async () => {
    const { id } = await planned();
    await travel.saveTrip({ id, notes: 'From the Mac', was: '' });
    expect((await travel.saveTrip({ id, notes: 'From the phone', was: '' }))?.notes).toBe('From the Mac');
    expect((await travel.saveTrip({ id, notes: 'Both', was: 'From the Mac' }))?.notes).toBe('Both');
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
});

describe('deleteTrip', () => {
  it('moves the trip receipts to the travel trash instead of deleting them', async () => {
    const trip = await newTrip({ name: 'Bergen', from: '2026-11-01', to: '2026-11-03' });
    await upload(trip.id);
    const [file] = leftovers();
    await travel.deleteTrip(trip.id);
    expect(leftovers()).toEqual([]);
    expect(fs.readdirSync(path.join(home, '.mekk', 'travel', 'trash'))).toContain(file);
  });
});
