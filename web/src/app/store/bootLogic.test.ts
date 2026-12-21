import { describe, expect, it } from 'bun:test';
import { bootAction } from './bootLogic';

describe('bootAction', () => {
  it('offers a reload over unsaved editor text', () => {
    expect(bootAction({ changed: true, bundled: false, dirty: true })).toBe('notice');
  });
  it('never reloads the bundled app', () => {
    expect(bootAction({ changed: true, bundled: true, dirty: false })).toBe('none');
    expect(bootAction({ changed: true, bundled: true, dirty: true })).toBe('none');
  });
});
