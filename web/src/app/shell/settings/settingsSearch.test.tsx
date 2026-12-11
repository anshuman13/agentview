import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { EditorSettings } from './EditorSettings';
import { SettingsSearch, settingMatches } from './settingsSearch';

describe('settings search', () => {
  it('matches every word in the group, label or hint, in any case', () => {
    expect(settingMatches('font', 'Appearance', 'Code font size', '13 is the default')).toBe(true);
    expect(settingMatches('appear THEME', 'Appearance', 'Theme')).toBe(true);
    expect(settingMatches('about', 'About', 'Mac name', 'Shown instead of the hostname')).toBe(true);
    expect(settingMatches('theme width', 'Appearance', 'Theme')).toBe(false);
  });
  it('skips labels and hints that are not text', () => {
    expect(settingMatches('models', 'Models', { label: 'node' }, undefined)).toBe(true);
    expect(settingMatches('node', 'Models', { label: 'node' })).toBe(false);
  });
  it('finds the editor settings', () => {
    const search = (query: string) =>
      renderToStaticMarkup(
        <SettingsSearch value={{ query, group: 'Editor' }}>
          <EditorSettings onBack={() => undefined} />
        </SettingsSearch>,
      );
    const tab = search('tab size');
    expect(tab).toContain('Tab size');
    expect(tab).not.toContain('Format on save');
    const format = search('format on save');
    expect(format).toContain('Format on save');
    expect(format).not.toContain('Tab size');
  });
});
