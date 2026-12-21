export function backoffDelay(attempt: number, rand: () => number = Math.random): number {
  const n = Number.isFinite(attempt) ? Math.max(0, Math.floor(attempt)) : 0;
  const step = n < 4 ? 1000 * 2 ** n : 15_000;
  return step * (1 + (rand() * 2 - 1) * 0.2);
}
