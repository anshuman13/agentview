import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'bun:test';
import { stubEnv, unstubAllEnvs } from '../../../../testing.js';

let home: string;
let integrations: typeof import('../../integrations/travel.js');
let travelTool: typeof import('./travel.js').travelTool;

// Bun keeps a module mock for every later test file, so the real module goes back after this one. A file that first
// imports it later can still get this mock, so the mock also hands every call to the real module once this file ends.
const realModule = { ...(await import('../claude/stream/receipts.js')) };
let mocked = true;
afterAll(() => {
  mocked = false;
  vi.mock('../claude/stream/receipts.js', () => realModule);
});
const fake = {
  findTrips: async () => [],
  readable: (_mime: string) => false,
  readReceipt: async () => ({}),
};
vi.mock('../claude/stream/receipts.js', () => ({
  findTrips: (...a: Parameters<typeof realModule.findTrips>) =>
    mocked ? fake.findTrips() : realModule.findTrips(...a),
  readable: (mime: string) => (mocked ? fake.readable(mime) : realModule.readable(mime)),
  readReceipt: (...a: Parameters<typeof realModule.readReceipt>) =>
    mocked ? fake.readReceipt() : realModule.readReceipt(...a),
}));

const ctx = {
  cwd: '/tmp',
  chatId: null,
  provider: 'claude' as const,
  host: { setStatus: () => undefined, goal: () => false, startChat: () => undefined },
};
const run = (args: Record<string, unknown>) => travelTool.handler(args as never, ctx as never);
const trip = async (id: string) => (await integrations.travelData()).trips.find((t) => t.id === id)!;

beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'travel-tool-'));
  stubEnv('HOME', home);
  integrations = await import('../../integrations/travel.js');
  ({ travelTool } = await import('./travel.js'));
});

afterAll(() => {
  unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
});

beforeEach(async () => {
  for (const t of (await integrations.travelData()).trips) await integrations.deleteTrip(t.id);
  await integrations.setHome('');
});

describe('travel tool', () => {
  it('returns an error line for unknown ids and missing fields', async () => {
    const t = (await integrations.saveTrip({ name: 'Lyon', from: '', to: '' }))!;
    expect(await run({ action: 'get', trip: 'nope' })).toBe('No trip nope.');
    expect(await run({ action: 'notes', text: 'x' })).toBe('No trip (trip missing).');
    expect(await run({ action: 'check_set', trip: t.id, item: 'nope', done: true })).toBe('No item nope on this trip.');
    expect(await run({ action: 'plan_remove', trip: t.id, item: 'nope' })).toBe('No item nope on this trip.');
    expect(await run({ action: 'plan_add', trip: t.id, plan: { title: 'x' } })).toBe(
      'plan needs a title and a day as YYYY-MM-DD.',
    );
    expect(await run({ action: 'check_add', trip: t.id })).toBe('text is required.');
  });

  it('sets edited on a calendar trip that really changes', async () => {
    await integrations.saveTrip({ name: 'Lyon', from: '2026-12-01', to: '2026-12-03' });
    const id = (await integrations.travelData()).trips[0].id;
    const raw = path.join(home, '.agentview', 'travel', 'travel.json');
    const data = JSON.parse(fs.readFileSync(raw, 'utf8'));
    data.trips[0].calendar = true;
    fs.writeFileSync(raw, JSON.stringify(data));
    await run({ action: 'notes', trip: id, text: 'same' });
    expect((await trip(id)).edited).toBe(true);
  });
});
