import { it } from 'bun:test';

// biome-ignore lint/suspicious/noExplicitAny: fixture cases are parsed JSON
type Case = any;

// One test per fixture list: runs every case and names the failing one.
export function each(label: string, list: readonly Case[], fn: (c: Case) => unknown): void {
  it(label, async () => {
    for (const c of list) {
      try {
        await fn(c);
      } catch (e) {
        const name = c?.name ?? JSON.stringify(c).slice(0, 80);
        throw new Error(`${label}: ${name}\n${e instanceof Error ? e.message : e}`);
      }
    }
  });
}
