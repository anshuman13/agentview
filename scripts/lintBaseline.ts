// Compares lint counts per rule and file with the baseline: `worse` rose above it, `shrink` fell below it, each with
// the count now.
export function compareBaseline(counts: Record<string, number>, baseline: Record<string, number>) {
  const worse = Object.entries(counts).filter(([key, n]) => n > (baseline[key] ?? 0));
  const shrink = Object.entries(baseline)
    .filter(([key, n]) => (counts[key] ?? 0) < n)
    .map(([key]): [string, number] => [key, counts[key] ?? 0]);
  return { worse, shrink };
}
