import { atTime, nextNine } from './engine';
import type { Profile } from '../../data/sync';

export const snoozeLaterAt = (at: string | number | null, now: number, profile?: Profile) =>
  nextNine(new Date(Math.max(atTime(at) ?? 0, now)), profile);

export function todayAt(at: string | number | null, now: number) {
  const from = new Date(atTime(at) ?? now);
  const t = new Date(now).setHours(from.getHours(), from.getMinutes(), 0, 0);
  return t > now ? t : now;
}
