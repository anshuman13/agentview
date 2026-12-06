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
});
