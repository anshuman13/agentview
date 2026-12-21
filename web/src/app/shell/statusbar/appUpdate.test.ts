import { describe, expect, it } from 'bun:test';
import { appUpdateItem } from './appUpdate';

describe('appUpdateItem', () => {
  it('asks for a reopen while the window is older than the installed build', () => {
    expect(appUpdateItem('current', true, 'abc1234def', 'abc1234')).toBeNull();
    expect(appUpdateItem('current', true, 'fff0000aaa', 'abc1234')).toMatchObject({
      text: 'Reopen to finish the update',
      click: false,
    });
    expect(appUpdateItem('current', true, '', 'abc1234')).toBeNull();
    expect(appUpdateItem('current', true, 'fff0000aaa', '')).toBeNull();
  });
});
