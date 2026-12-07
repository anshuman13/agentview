import { afterAll, describe, expect, it, vi } from 'bun:test';
import * as util from '../../ui/util';
import * as button from '../../ui/Button';

const copyText = vi.fn(() => Promise.resolve());
const flashCopied = vi.fn();
// Bun keeps a module mock for every later test file, so the real modules go back after this one.
const realModules = {
  '../../ui/util': { ...(await import('../../ui/util')) },
  '../../ui/Button': { ...(await import('../../ui/Button')) },
};
afterAll(() => {
  for (const [name, mod] of Object.entries(realModules)) vi.mock(name, () => mod);
});
vi.mock('../../ui/util', () => ({ ...util, copyText }));
vi.mock('../../ui/Button', () => ({ ...button, flashCopied }));
const { copyCode } = await import('./MarkdownDoc');

const el = (closest: Record<string, unknown>, code?: string) =>
  ({ closest: (s: string) => closest[s] ?? null, querySelector: () => ({ textContent: code }) }) as unknown as Element;

describe('copyCode', () => {
  it('copies the code of the block whose Copy was clicked and flashes its check', async () => {
    const block = el({}, 'bun test');
    const button = el({ '.doc-code': block });
    expect(copyCode(el({ '[data-copy]': button }))).toBe(true);
    expect(copyText).toHaveBeenCalledWith('bun test');
    await Promise.resolve();
    expect(flashCopied).toHaveBeenCalledWith(button);
  });

  it('leaves clicks outside a Copy button alone', () => {
    copyText.mockClear();
    expect(copyCode(el({}))).toBe(false);
    expect(copyText).not.toHaveBeenCalled();
  });
});
