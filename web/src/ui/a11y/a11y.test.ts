import { describe, expect, it } from 'bun:test';
import { anchorPosition } from './anchor';
import { dismissKey } from './dismiss';
import { rovingNext } from './roving';

describe('rovingNext', () => {
  it('wraps ArrowRight and ArrowLeft in a horizontal list', () => {
    expect(rovingNext('ArrowRight', 2, 3, { orientation: 'horizontal' })).toBe(0);
    expect(rovingNext('ArrowLeft', 0, 3, { orientation: 'horizontal' })).toBe(2);
    expect(rovingNext('ArrowDown', 0, 3, { orientation: 'horizontal' })).toBe(-1);
  });

  it('stops at the ends without wrap and starts from nothing focused', () => {
    expect(rovingNext('ArrowDown', 3, 4, { wrap: false })).toBe(3);
    expect(rovingNext('ArrowUp', 0, 4, { wrap: false })).toBe(0);
    expect(rovingNext('ArrowDown', -1, 4)).toBe(0);
    expect(rovingNext('ArrowUp', -1, 4)).toBe(3);
    expect(rovingNext('ArrowDown', 0, 0)).toBe(-1);
  });
});

describe('dismissKey', () => {
  it('closes on Esc and refocuses the trigger', () => {
    const calls: string[] = [];
    const e = { key: 'Escape', stopPropagation: () => calls.push('stop') };
    expect(dismissKey(e, () => calls.push('close'), { focus: () => calls.push('focus') })).toBe(true);
    expect(calls).toEqual(['stop', 'close', 'focus']);
  });
});

describe('anchorPosition', () => {
  const view = { width: 1000, height: 800 };

  it('keeps the box inside the viewport', () => {
    expect(anchorPosition({ left: 900, top: 50, bottom: 80 }, view).left).toBe(592);
    expect(anchorPosition({ left: -20, top: 50, bottom: 80 }, view).left).toBe(8);
  });
});
