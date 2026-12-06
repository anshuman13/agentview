import { describe, expect, it } from 'bun:test';
import { appUpdateItem } from './appUpdate';

describe('appUpdateItem', () => {
  it('shows ready and building in the desktop app only', () => {
    expect(appUpdateItem('ready', true)).toMatchObject({ text: 'Desktop update ready', click: true });
    expect(appUpdateItem('building', true)).toMatchObject({ text: 'Building desktop app', click: false });
    expect(appUpdateItem('current', true)).toBeNull();
    expect(appUpdateItem('none', true)).toBeNull();
    expect(appUpdateItem(null, true)).toBeNull();
    expect(appUpdateItem('ready', false)).toBeNull();
  });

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
