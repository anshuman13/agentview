import { describe, expect, it, vi } from 'bun:test';
import { createStore } from './createStore';

describe('createStore', () => {
  it('skips same-reference set and no-change patch, notifies on deep-equal new object', () => {
    const obj = { a: 1 };
    const s = createStore(obj);
    const fn = vi.fn();
    s.subscribe(fn);
    s.set(obj);
    s.patch({ a: 1 });
    expect(fn).not.toHaveBeenCalled();
    s.set({ a: 1 });
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
