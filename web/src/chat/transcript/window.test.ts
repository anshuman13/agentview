import { describe, expect, it } from 'bun:test';
import { hiddenCount, stageRows } from './window';

describe('staged rows', () => {
  it('steps by a batch and stops at the target', () => {
    expect(stageRows(30, 150)).toBe(60);
    expect(stageRows(120, 150)).toBe(150);
    expect(stageRows(30, 20)).toBe(20);
    expect(stageRows(10, 100, 5)).toBe(15);
  });
});

describe('hidden count', () => {
  it('adds the events left out of the init to the rows the window hides', () => {
    expect(hiddenCount(250, 150, 150)).toBe(250);
    expect(hiddenCount(250, 200, 150)).toBe(300);
    expect(hiddenCount(0, 100, 150)).toBe(0);
  });
});
