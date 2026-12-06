import { describe, expect, it } from 'bun:test';
import { anchorPosition } from './anchor';
import { describedBy } from './describedBy';
import { dismissKey, pressedOutside } from './dismiss';
import { focusAfterRemoval, rovingNext } from './roving';
import { isTypeKey, typeBuffer } from './typeahead';

describe('rovingNext', () => {
  it('wraps ArrowRight and ArrowLeft in a horizontal list', () => {
    expect(rovingNext('ArrowRight', 2, 3, { orientation: 'horizontal' })).toBe(0);
    expect(rovingNext('ArrowLeft', 0, 3, { orientation: 'horizontal' })).toBe(2);
    expect(rovingNext('ArrowDown', 0, 3, { orientation: 'horizontal' })).toBe(-1);
  });

  it('jumps to the ends on Home and End', () => {
    expect(rovingNext('Home', 2, 4)).toBe(0);
    expect(rovingNext('End', 0, 4)).toBe(3);
  });

  it('stops at the ends without wrap and starts from nothing focused', () => {
    expect(rovingNext('ArrowDown', 3, 4, { wrap: false })).toBe(3);
    expect(rovingNext('ArrowUp', 0, 4, { wrap: false })).toBe(0);
    expect(rovingNext('ArrowDown', -1, 4)).toBe(0);
    expect(rovingNext('ArrowUp', -1, 4)).toBe(3);
    expect(rovingNext('ArrowDown', 0, 0)).toBe(-1);
  });
});

describe('focusAfterRemoval', () => {
  it('moves to the next row, else the previous, else the list', () => {
    expect(focusAfterRemoval(1, 3)).toBe(1);
    expect(focusAfterRemoval(3, 3)).toBe(2);
    expect(focusAfterRemoval(0, 0)).toBe(-1);
  });
});

describe('typeBuffer', () => {
  it('adds keys within 700ms and starts over after', () => {
    const b = typeBuffer();
    expect(b.push('s', 0)).toBe('s');
    expect(b.push('n', 699)).toBe('sn');
    expect(b.push('d', 1399)).toBe('d');
    b.clear();
    expect(b.push('x', 1400)).toBe('x');
  });

  it('counts only plain printable keys', () => {
    const k = { ctrlKey: false, metaKey: false, altKey: false };
    expect(isTypeKey({ ...k, key: 'a' })).toBe(true);
    expect(isTypeKey({ ...k, key: ' ' })).toBe(false);
    expect(isTypeKey({ ...k, key: 'ArrowDown' })).toBe(false);
    expect(isTypeKey({ ...k, key: 'a', metaKey: true })).toBe(false);
    expect(isTypeKey({ ...k, key: 'a', isComposing: true })).toBe(false);
  });
});

describe('dismissKey', () => {
  it('closes on Esc and refocuses the trigger', () => {
    const calls: string[] = [];
    const e = { key: 'Escape', stopPropagation: () => calls.push('stop') };
    expect(dismissKey(e, () => calls.push('close'), { focus: () => calls.push('focus') })).toBe(true);
    expect(calls).toEqual(['stop', 'close', 'focus']);
  });

  it('ignores other keys', () => {
    let closed = false;
    expect(
      dismissKey({ key: 'Enter', stopPropagation: () => {} }, () => {
        closed = true;
      }),
    ).toBe(false);
    expect(closed).toBe(false);
  });

  it('counts a press outside the box and trigger', () => {
    const node = (inside: unknown[]) => ({ contains: (n: unknown) => inside.includes(n) }) as unknown as Node;
    const target = {} as Node;
    expect(pressedOutside(target, node([]), node([]))).toBe(true);
    expect(pressedOutside(target, node([target]), node([]))).toBe(false);
    expect(pressedOutside(target, node([]), node([target]))).toBe(false);
  });
});

describe('anchorPosition', () => {
  const view = { width: 1000, height: 800 };
  it('opens below a trigger in the top half and above one in the bottom half', () => {
    expect(anchorPosition({ left: 100, top: 50, bottom: 80 }, view)).toEqual({ left: 100, top: 86, maxHeight: 706 });
    expect(anchorPosition({ left: 100, top: 600, bottom: 630 }, view)).toEqual({
      left: 100,
      bottom: 206,
      maxHeight: 586,
    });
  });

  it('keeps the box inside the viewport', () => {
    expect(anchorPosition({ left: 900, top: 50, bottom: 80 }, view).left).toBe(592);
    expect(anchorPosition({ left: -20, top: 50, bottom: 80 }, view).left).toBe(8);
  });
});

describe('describedBy', () => {
  it('joins the shown ids and leaves the attribute out when none', () => {
    expect(describedBy('a-hint', false, 'a-error')).toBe('a-hint a-error');
    expect(describedBy(undefined, false)).toBeUndefined();
  });
});
