import { useRef } from 'react';

export const TYPE_RESET = 700;

export function typeAhead(labels: string[], from: number, buffer: string): number {
  const lower = buffer.toLowerCase();
  const cycle = [...lower].every((c) => c === lower[0]);
  const text = cycle ? lower.slice(0, 1) : lower;
  const start = cycle ? from + 1 : Math.max(from, 0);
  for (let i = 0; i < labels.length; i++) {
    const at = (start + i) % labels.length;
    if (labels[at].trim().toLowerCase().startsWith(text)) return at;
  }
  return -1;
}

export function letterItem(keys: (string | null | undefined)[], key: string): number {
  const k = key.toLowerCase();
  return keys.findIndex((x) => !!x && x.toLowerCase() === k);
}

export const isTypeKey = (e: {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  isComposing?: boolean;
}) => e.key.length === 1 && e.key !== ' ' && !e.isComposing && !e.ctrlKey && !e.metaKey && !e.altKey;

export function typeBuffer(reset = TYPE_RESET) {
  let text = '';
  let last = -Infinity;
  return {
    push(key: string, now: number) {
      text = now - last >= reset ? key : text + key;
      last = now;
      return text;
    },
    clear() {
      text = '';
      last = -Infinity;
    },
  };
}

export function useTypeahead(reset = TYPE_RESET) {
  const buffer = useRef<ReturnType<typeof typeBuffer> | null>(null);
  buffer.current ??= typeBuffer(reset);
  return buffer.current;
}
