import { useRef } from 'react';

export const TYPE_RESET = 700;

// The next label starting with `buffer`, searching from `from`; a repeated single letter cycles past the current item.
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

// The item whose letter key matches, like Claude.app's title dropdown; letter keys win over type-ahead.
export function letterItem(keys: (string | null | undefined)[], key: string): number {
  const k = key.toLowerCase();
  return keys.findIndex((x) => !!x && x.toLowerCase() === k);
}

// A key that types into the buffer: one printable character, not space, no modifier, not composing.
export const isTypeKey = (e: {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  isComposing?: boolean;
}) => e.key.length === 1 && e.key !== ' ' && !e.isComposing && !e.ctrlKey && !e.metaKey && !e.altKey;

// The typed buffer: keys pressed within TYPE_RESET ms of the last one add to it, a later key starts over.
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
