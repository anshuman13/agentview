// The two pure rules behind StatTile and Meter, written again in Android ui/Data.kt and tied by
// shared/fixtures/stat-change.json and meter-state.json.

export type StatTone = 'gain' | 'loss' | 'flat' | 'none';
export type StatChange = { text: string; tone: StatTone };

// Signed percent from base to value, one decimal; flat when it rounds to zero, none without a base.
export function statChange(value: number, base: number | null | undefined): StatChange {
  if (base == null || base === 0 || !Number.isFinite(base) || !Number.isFinite(value))
    return { text: '', tone: 'none' };
  const tenths = Math.round(((value - base) * 1000) / Math.abs(base));
  if (tenths === 0) return { text: '0.0%', tone: 'flat' };
  return {
    text: `${tenths > 0 ? '+' : '-'}${(Math.abs(tenths) / 10).toFixed(1)}%`,
    tone: tenths > 0 ? 'gain' : 'loss',
  };
}

export type MeterLevel = 'ok' | 'near' | 'over';
export const METER_NEAR = 0.9;

// The filled share of the limit, 0 to 1, and the state: near from 90% of the limit (or `near`), over at or past it.
export function meterState(value: number, limit: number, near = METER_NEAR): { fraction: number; state: MeterLevel } {
  if (!(limit > 0) || !Number.isFinite(value)) return { fraction: 0, state: 'ok' };
  const raw = value / limit;
  const fraction = Math.max(0, Math.min(1, raw));
  return { fraction, state: raw >= 1 ? 'over' : raw >= near ? 'near' : 'ok' };
}
