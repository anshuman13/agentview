import { useState } from 'react';
import { ShowToggle } from '../Button';

const STEP = 50;

export function useWindow(key: string, step = STEP): [number, () => void] {
  const [w, setW] = useState({ key, n: step });
  if (w.key !== key) setW({ key, n: step });
  const n = w.key === key ? w.n : step;
  return [n, () => setW({ key, n: n + step })];
}

export function capGroups<K extends string, G extends Record<K, unknown[]>>(groups: G[], n: number, key: K): G[] {
  let left = n;
  return groups.flatMap((g) => {
    if (left <= 0) return [];
    const rows = g[key].slice(0, left);
    left -= rows.length;
    return [{ ...g, [key]: rows }];
  });
}

export function WindowMore({ shown, total, onMore }: { shown: number; total: number; onMore: () => void }) {
  if (total <= shown) return null;
  return <ShowToggle count={total - shown} onClick={onMore} />;
}
