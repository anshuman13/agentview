// PROV-07 measure: a year of usage samples into a fresh AGENTVIEW_LIMITS_DIR. Run line:
//   d=$(mktemp -d); AGENTVIEW_LIMITS_DIR=$d HOME=$d [PRUNE=1] bun scripts/audit/usageYear.ts $PWD/server/src/usage/store.ts
// A year of 5-minute samples for one account with 2.7 KB raw each; prune once a day when PRUNE=1.
import fs from 'node:fs';
const { saveSample, pruneSamples, closeStore, samplesSince } = await import(process.argv[2]);
const DAY = 86_400_000,
  start = Date.parse('2025-12-01T00:00:00Z');
const pad = 'x'.repeat(2600);
const raw = (i: number) => ({
  pad,
  rate_limits: { five_hour: { utilization: i % 100, resets_at: null }, seven_day: { utilization: 5, resets_at: null } },
});
for (let i = 0; i < 365 * 288; i++) {
  const at = start + i * 300_000;
  saveSample('main', raw(i) as never, at);
  if (process.env.PRUNE && i % 288 === 0) pruneSamples(at);
}
const now = start + 365 * DAY;
const p0 = performance.now();
if (process.env.PRUNE) pruneSamples(now);
console.log(`last prune ${(performance.now() - p0).toFixed(0)} ms`);
const t = performance.now();
for (let k = 0; k < 20; k++) samplesSince('main', now - 7 * DAY);
const q = (performance.now() - t) / 20;
closeStore();
const dir = process.env.AGENTVIEW_LIMITS_DIR ?? '';
const size = fs
  .readdirSync(dir)
  .filter((f) => f.startsWith('usage.db'))
  .reduce((n, f) => n + fs.statSync(`${dir}/${f}`).size, 0);
console.log(`prune=${process.env.PRUNE ?? 0} size=${(size / 1e6).toFixed(1)} MB week query=${q.toFixed(1)} ms`);
