import {
  formatAmount,
  splitTrips,
  tripState,
  type PlanItem,
  type Receipt,
  type Trip,
  type TripFacts,
} from '../../../shared/finance/travel';
import { plural } from '../ui/util';

const MAX_SIDE = 2000;
const fmt = (d: string, year: boolean, weekday = false) =>
  new Date(`${d}T12:00:00`).toLocaleDateString(undefined, {
    ...(weekday && { weekday: 'short' }),
    day: 'numeric',
    month: 'short',
    ...(year && { year: 'numeric' }),
  });

export function tripDates(t: Trip) {
  if (!t.from) return '';
  if (!t.to || t.to === t.from) return fmt(t.from, false);
  return `${fmt(t.from, false)} to ${fmt(t.to, false)}`;
}

export const dayLabel = (day: string, today: string) => `${fmt(day, false, true)}${day === today ? ' · Today' : ''}`;

// The trip under way, else the next upcoming one; undated and past trips never open on their own.
export const nextTrip = (trips: Trip[], today: string) =>
  splitTrips(trips, today).active.find((t) => tripState(t, today));

export const itemMeta = (i: PlanItem) => [i.ref, i.place].filter(Boolean).join(' · ');

// The client's local time as "YYYY-MM-DD HH:MM", to compare with the plan's wall-clock times.
export const localNow = () => new Date().toLocaleString('sv-SE').slice(0, 16);

// A trip row's meta line: the dates and the receipts total, or the receipt count before any amount is read.
export const tripMeta = (t: Trip, facts: TripFacts) =>
  [tripDates(t), facts.totals || (facts.receipts ? plural(facts.receipts, 'receipt') : '')].filter(Boolean).join(' · ');

// A receipt row's meta line: the date and the category; the amount trails the row.
export const receiptMeta = (r: Receipt) => [r.date ? fmt(r.date, false) : '', r.category].filter(Boolean).join(' · ');

export function receiptAmount(r: Receipt) {
  if (r.read === 'pending') return 'Reading…';
  if (r.amount != null) return `${formatAmount(r.amount)} ${r.currency}`;
  return r.read === 'failed' ? 'Could not read' : 'No amount';
}

export const isImage = (r: Receipt) => r.mime.startsWith('image/') && r.mime !== 'image/heic';

// A photo is scaled to at most 2000px on its long side as a JPEG, so phone photos upload fast and Claude can read them.
export async function shrink(f: File): Promise<{ blob: Blob; name: string }> {
  if (!/^image\/(jpeg|png|webp)$/.test(f.type)) return { blob: f, name: f.name };
  try {
    const img = await createImageBitmap(f);
    const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
    if (scale === 1 && f.size < 3_000_000) return { blob: f, name: f.name };
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.85));
    return blob ? { blob, name: f.name.replace(/\.\w+$/, '') + '.jpg' } : { blob: f, name: f.name };
  } catch {
    return { blob: f, name: f.name };
  }
}

// Dropped files Travel keeps as receipts: images and PDFs, the same kinds Add files offers.
export const receiptFiles = (files: File[]) =>
  files.filter((f) => /^image\/|^application\/pdf$/.test(f.type) || /\.(pdf|heic)$/i.test(f.name));
