import { provider, providerIds } from '../agent/registry.js';
import type { UsageSource } from '../agent/types.js';
import { log } from '../log.js';
import { pruneSamples, saveSample, type UsageKey } from './store.js';

const EVERY_MS = 5 * 60_000;
const PRUNE_EVERY = 288; // runs, one day

// One sample per signed-in account of each provider, read one at a time; a failed read is logged and skipped.
export async function sampleAll(sources: UsageSource[] = providerIds().map((p) => provider(p).usage)) {
  for (const u of sources) {
    for (const key of await u.keys().catch(() => [] as UsageKey[])) {
      try {
        const raw = await u.sample(key);
        if (raw) saveSample(key, raw);
      } catch (err) {
        log('usage', `sample ${key}`, err);
      }
    }
  }
}

export function startSampler() {
  for (const p of providerIds()) provider(p).usage.backfill?.();
  let runs = 0;
  const run = () => {
    if (runs++ % PRUNE_EVERY === 0)
      try {
        pruneSamples();
      } catch (err) {
        log('usage', 'prune', err);
      }
    void sampleAll();
  };
  run();
  setInterval(run, EVERY_MS).unref();
}
