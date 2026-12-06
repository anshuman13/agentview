import { describe, expect, it } from 'bun:test';
import { bootAction } from './bootLogic';

describe('bootAction', () => {
  it('reloads a clean page on a new boot', () => {
    expect(bootAction({ changed: true, bundled: false, dirty: false })).toBe('reload');
  });
  it('offers a reload over unsaved editor text', () => {
    expect(bootAction({ changed: true, bundled: false, dirty: true })).toBe('notice');
  });
  it('never reloads the bundled app', () => {
    expect(bootAction({ changed: true, bundled: true, dirty: false })).toBe('none');
    expect(bootAction({ changed: true, bundled: true, dirty: true })).toBe('none');
  });
  it('does nothing on the same boot', () => {
    expect(bootAction({ changed: false, bundled: false, dirty: true })).toBe('none');
  });
});
