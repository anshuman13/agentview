import { errText } from '../../../shared/util.js';
import { provider, providerIds } from '../agent/registry.js';
import type { UsageSource } from '../agent/types.js';
import { saveSample, type UsageKey } from './store.js';

const EVERY_MS = 5 * 60_000;

// One sample per signed-in account of each provider, read one at a time; a failed read is logged and skipped.
export async function sampleAll(sources: UsageSource[] = providerIds().map((p) => provider(p).usage)) {
  for (const u of sources) {
    for (const key of await u.keys().catch(() => [] as UsageKey[])) {
      try {
        const raw = await u.sample(key);
        if (raw) saveSample(key, raw);
      } catch (err) {
        console.error(`usage sample ${key}:`, errText(err));
      }
    }
  }
}

export function startSampler() {
  for (const p of providerIds()) provider(p).usage.backfill?.();
  const run = () => void sampleAll();
  run();
  setInterval(run, EVERY_MS).unref();
}
