import { describe, expect, it } from 'bun:test';
import { bootAction } from './bootLogic';

describe('bootAction', () => {
  it('offers a reload over unsaved editor text', () => {
    expect(bootAction({ changed: true, dirty: true })).toBe('notice');
  });
  it('reloads a clean page and ignores an unchanged boot', () => {
    expect(bootAction({ changed: true, dirty: false })).toBe('reload');
    expect(bootAction({ changed: false, dirty: true })).toBe('none');
  });
});
