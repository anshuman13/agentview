import { DAY } from '../../../shared/time.js';
import os from 'node:os';
import path from 'node:path';
import { shortId } from '../../../shared/node/ids.js';
import { mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { findTrips, readable, readReceipt } from '../agent/claude/stream/receipts.js';
import { hubRows } from './assistant.js';
import { jsonFile } from '../../../shared/node/json.js';
import { NotFound, BadRequest, readBytes, type Body } from '../../../shared/node/http.js';
import {
  applyTripSave,
  CATEGORIES,
  cleanPlan,
  fileTrip,
  mergeTrips,
  mimeOf,
  type Receipt,
  type Trip,
  type TripFields,
  type TravelData,
} from '../../../shared/travel/travel.js';

const travelDir = () => path.join(os.homedir(), '.mekk', 'travel');
const filesDir = () => path.join(travelDir(), 'files');
const trashDir = () => path.join(travelDir(), 'trash');

// A deleted trip's or receipt's file moves to travel/trash, kept 7 days, since travel is backed up only once a day.
async function toTrash(file: string) {
  await mkdir(trashDir(), { recursive: true });
  for (const old of await readdir(trashDir())) {
    const at = (await stat(path.join(trashDir(), old)).catch(() => null))?.mtimeMs ?? Date.now();
    if (Date.now() - at > 7 * DAY) await rm(path.join(trashDir(), old), { force: true });
  }
  const now = new Date();
  await rename(path.join(filesDir(), file), path.join(trashDir(), file))
    .then(() => utimes(path.join(trashDir(), file), now, now))
    .catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'ENOENT') throw err;
    });
}
const store = jsonFile<TravelData>(() => path.join(travelDir(), 'travel.json'), { trips: [], receipts: [] });
const MAX_FILE = 30_000_000;
// The currency the receipt sheet shows as its placeholder, saved when an amount is typed without one.
const DEFAULT_CURRENCY = 'NOK';

const STALE = 5 * 60_000;

// A read still pending after 5 minutes was cut off by a restart, so it shows as failed.
export async function travelData(now = Date.now()) {
  const d = await store.read();
  return {
    ...d,
    receipts: d.receipts.map((r) =>
      r.read === 'pending' && now - r.addedAt > STALE ? { ...r, read: 'failed' as const } : r,
    ),
  };
}

const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');
const text = (v: unknown, max: number) =>
  String(v ?? '')
    .trim()
    .slice(0, max);

const MAX_NOTES = 20_000;

// Only what is sent is saved. `was` is the note that the sent one was typed over: when another device changed the note
// since, it stays, and the answer holds it for the app to ask.
export async function saveTrip(body: Record<string, unknown>) {
  const id = String(body.id ?? '');
  const name = text(body.name, 120);
  if (!name && (!id || 'name' in body)) throw new BadRequest('A trip needs a name');
  const notes = String(body.notes ?? '').trim();
  if (notes.length > MAX_NOTES) throw new BadRequest('Notes hold at most 20,000 characters');
  let saved: Trip | undefined;
  await store.update((d) => {
    const old = d.trips.find((t) => t.id === id);
    if (id && !old) throw new NotFound('Trip not found');
    const passed = !!old && 'was' in body && ![String(body.was).trim(), notes].includes(old.notes.trim());
    const fields: TripFields = {
      ...('name' in body && { name }),
      ...('from' in body && { from: day(body.from) }),
      ...('to' in body && { to: day(body.to) }),
      ...('notes' in body && !passed && { notes }),
      ...('plan' in body && { plan: body.plan }),
    };
    const trip: Trip = old
      ? applyTripSave(old, fields, shortId)
      : { id: shortId(), createdAt: Date.now(), name, from: day(body.from), to: day(body.to), notes };
    saved = trip;
    return { ...d, trips: old ? d.trips.map((t) => (t.id === id ? trip : t)) : [...d.trips, trip] };
  });
  return saved;
}

// Saves one item of the plan, or takes it out with `remove`. An item that was taken out meanwhile only comes back with
// `again`; without it the answer is `gone`.
export async function savePlanItem(body: Record<string, unknown>) {
  const [item] = cleanPlan([body.item], () => '');
  if (!item && !body.remove) throw new BadRequest('An item needs a title and a day');
  let gone = false;
  const trip = await updateTrip(String(body.trip ?? ''), (t) => {
    const plan = t.plan ?? [];
    if (body.remove) return { plan: plan.filter((i) => i.id !== body.remove) };
    const known = !!item.id && plan.some((i) => i.id === item.id);
    gone = !!item.id && !known && body.again !== true;
    if (gone) return {};
    return { plan: known ? plan.map((i) => (i.id === item.id ? item : i)) : [...plan, item] };
  });
  if (!trip) throw new NotFound('Trip not found');
  return { gone };
}

export async function updateTrip(id: string, change: (t: Trip) => Pick<TripFields, 'notes' | 'plan' | 'checklist'>) {
  let saved: Trip | null = null;
  await store.update((d) => {
    const old = d.trips.find((t) => t.id === id);
    if (!old) return d;
    const trip = applyTripSave(old, change(old), shortId);
    saved = trip;
    return { ...d, trips: d.trips.map((t) => (t.id === id ? trip : t)) };
  });
  return saved as Trip | null;
}

// A tick from the trip page flips one item, so items added meanwhile stay. It does not count as an edit of a calendar trip.
export async function setCheck(body: Record<string, unknown>) {
  const id = String(body.id ?? '');
  await store.update((d) => {
    const trip = d.trips.find((t) => t.id === body.trip);
    if (!trip) throw new NotFound('Trip not found');
    if (!trip.checklist?.some((c) => c.id === id)) throw new NotFound('Item not found');
    const checklist = trip.checklist.map((c) => (c.id === id ? { ...c, done: body.done === true } : c));
    return { ...d, trips: d.trips.map((t) => (t === trip ? { ...trip, checklist } : t)) };
  });
  return { ok: true };
}

export async function setHome(value: unknown) {
  const home = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
  await store.update((d) => ({ ...d, home }));
  return { home };
}

export async function deleteTrip(id: string) {
  let gone: Receipt[] = [];
  await store.update((d) => {
    gone = d.receipts.filter((r) => r.tripId === id);
    const trip = d.trips.find((t) => t.id === id);
    const dismissed = trip?.calendar ? [...(d.dismissed ?? []), { from: trip.from, to: trip.to }] : d.dismissed;
    return {
      ...d,
      trips: d.trips.filter((t) => t.id !== id),
      receipts: d.receipts.filter((r) => r.tripId !== id),
      dismissed,
    };
  });
  for (const r of gone) await toTrash(r.file);
  return { ok: true };
}

export async function addReceipt(req: Body, tripId: string, name: string) {
  const d = await store.read();
  if (tripId && !d.trips.some((t) => t.id === tripId)) throw new NotFound('Trip not found');
  if (!tripId && !d.trips.length) throw new BadRequest('Add a trip first');
  const bytes = await readBytes(req, MAX_FILE, 'Receipts over 30 MB cannot be added');
  const safe =
    path
      .basename(name)
      .replace(/[^\w.-]+/g, '-')
      .slice(-80) || 'receipt';
  const id = shortId();
  const file = `${id}-${safe}`;
  await mkdir(filesDir(), { recursive: true });
  await writeFile(path.join(filesDir(), file), bytes);
  const mime = mimeOf(safe);
  const receipt: Receipt = {
    id,
    tripId,
    file,
    name: safe,
    mime,
    merchant: '',
    amount: null,
    currency: '',
    date: '',
    category: 'Other',
    note: '',
    read: readable(mime) ? 'pending' : 'skipped',
    addedAt: Date.now(),
  };
  let stored: Receipt | undefined;
  try {
    if (tripId) {
      stored = await fileUnderTrip(receipt);
      return stored;
    }
    const filled = await readFirst(receipt);
    await store.update((cur) => {
      const trip = fileTrip(cur.trips, filled.date, local(Date.now()).slice(0, 10));
      if (!trip) return cur;
      stored = { ...filled, tripId: trip.id };
      return { ...cur, receipts: [...cur.receipts, stored] };
    });
    if (!stored) throw new BadRequest('Add a trip first');
    return stored;
  } finally {
    if (!stored) await rm(path.join(filesDir(), file), { force: true });
  }
}

async function fileUnderTrip(receipt: Receipt) {
  await store.update((cur) => ({ ...cur, receipts: [...cur.receipts, receipt] }));
  if (receipt.read === 'pending') void fillIn(receipt);
  return receipt;
}

async function readFirst(receipt: Receipt): Promise<Receipt> {
  const found =
    receipt.read === 'pending'
      ? await readReceipt(path.join(filesDir(), receipt.file), receipt.mime).catch(() => null)
      : null;
  const read = found ? 'done' : receipt.read === 'pending' ? 'failed' : 'skipped';
  return { ...receipt, ...(found && fill(receipt, found)), read };
}

async function fillIn(r: Receipt) {
  const found = await readReceipt(path.join(filesDir(), r.file), r.mime).catch(() => null);
  await store.update((d) => ({
    ...d,
    receipts: d.receipts.map((x) =>
      x.id !== r.id ? x : { ...x, ...fill(x, found ?? {}), read: found ? 'done' : 'failed' },
    ),
  }));
}

// A field that was typed in stays.
const fill = (x: Receipt, f: Partial<Receipt>) => ({
  merchant: x.merchant || f.merchant || '',
  amount: x.amount ?? f.amount ?? null,
  currency: x.currency || f.currency || (x.amount !== null ? DEFAULT_CURRENCY : ''),
  date: x.date || f.date || '',
  category: x.category !== 'Other' ? x.category : (f.category ?? 'Other'),
});

function amountOf(value: unknown, old: number | null) {
  const amount = value === '' || value === null ? null : Number(String(value ?? old ?? '').replace(',', '.'));
  return amount != null && Number.isFinite(amount) ? amount : null;
}

function editedReceipt(old: Receipt, body: Record<string, unknown>, trips: Trip[]): Receipt {
  const amount = amountOf(body.amount, old.amount);
  return {
    ...old,
    merchant: 'merchant' in body ? text(body.merchant, 80) : old.merchant,
    amount: 'amount' in body ? amount : old.amount,
    currency:
      ('currency' in body ? text(body.currency, 3).toUpperCase() : old.currency) ||
      // While the file is read, the currency can still come from it.
      (amount !== null && old.read !== 'pending' ? DEFAULT_CURRENCY : ''),
    date: 'date' in body ? day(body.date) : old.date,
    category: CATEGORIES.find((c) => c === body.category) ?? old.category,
    note: 'note' in body ? text(body.note, 500) : old.note,
    tripId: typeof body.tripId === 'string' && trips.some((t) => t.id === body.tripId) ? body.tripId : old.tripId,
  };
}

export async function updateReceipt(body: Record<string, unknown>) {
  const id = String(body.id ?? '');
  let saved: Receipt | undefined;
  await store.update((d) => {
    const old = d.receipts.find((r) => r.id === id);
    if (!old) throw new NotFound('Receipt not found');
    const edited = editedReceipt(old, body, d.trips);
    saved = edited;
    return { ...d, receipts: d.receipts.map((r) => (r.id === id ? edited : r)) };
  });
  return saved;
}

export async function deleteReceipt(id: string) {
  let file = '';
  await store.update((d) => {
    file = d.receipts.find((r) => r.id === id)?.file ?? '';
    return { ...d, receipts: d.receipts.filter((r) => r.id !== id) };
  });
  if (file) await toTrash(file);
  return { ok: true };
}

export async function receiptFile(id: string) {
  const r = (await store.read()).receipts.find((x) => x.id === id);
  if (!r) throw new NotFound('Receipt not found');
  return { body: await readFile(path.join(filesDir(), r.file)), mime: r.mime, name: r.name };
}

const pad = (n: number) => String(n).padStart(2, '0');
const local = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export function eventLines(rows: Record<string, unknown>[], now: number) {
  const lines = rows
    .filter((r) => r.calendar_url && Number(r.starts_at) > now - 30 * DAY && Number(r.starts_at) < now + 120 * DAY)
    .sort((a, b) => Number(a.starts_at) - Number(b.starts_at))
    .map((r) =>
      [
        local(Number(r.starts_at)),
        local(Number(r.ends_at || r.starts_at)),
        String(r.title ?? '').trim(),
        String(r.room ?? '').trim(),
      ].join(' | '),
    );
  return [...new Set(lines)].join('\n');
}

export async function scanCalendar(now = Date.now(), find = findTrips) {
  const events = eventLines(await hubRows('meetings'), now);
  if (!events) return { added: 0, updated: 0 };
  const found = await find(events);
  let result = { added: 0, updated: 0 };
  await store.update((d) => {
    const { added, updated, ...next } = mergeTrips(d, found, shortId, now, local(now).slice(0, 10));
    result = { added, updated };
    return next;
  });
  return result;
}
