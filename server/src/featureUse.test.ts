import { existsSync, readFileSync, rmSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { FEATURE_USE_FILE, clearFeatureUse, featureUse, recordFeature, recordRoute } from './featureUse.js';
import { loadSettings, saveSettings } from './settings.js';

const setting = (featureUse: boolean) => saveSettings({ ...loadSettings(), featureUse });
const days = () => JSON.parse(readFileSync(FEATURE_USE_FILE, 'utf8')).days as Record<string, Record<string, unknown>>;

describe('feature use', () => {
  beforeEach(() => rmSync(FEATURE_USE_FILE, { force: true }));
  afterEach(() => setting(false));

  it('records nothing and creates no file while off', async () => {
    await setting(false);
    expect(await recordRoute('page:mcp', 'web')).toEqual({ recorded: false });
    expect(await recordRoute('nope', 'web')).toEqual({ recorded: false });
    expect(existsSync(FEATURE_USE_FILE)).toBe(false);
    expect(await featureUse()).toEqual({ days: {}, clients: {} });
  });

  it('drops days older than 90 on the next write', async () => {
    await setting(true);
    const now = new Date(2026, 10, 10, 12);
    await recordFeature('page:mcp', 'web', new Date(2026, 10, 10 - 91, 12));
    await recordFeature('page:mcp', 'web', new Date(2026, 10, 10 - 90, 12));
    await recordFeature('page:mcp', 'web', now);
    expect(Object.keys(days())).toEqual(['2026-08-12', '2026-11-10']);
    expect(Object.keys((await featureUse(now)).days)).toEqual(['2026-08-12', '2026-11-10']);
  });

  it('the write re-checks the setting, and turning off deletes the file', async () => {
    await setting(true);
    await recordFeature('page:mcp', 'web');
    expect(existsSync(FEATURE_USE_FILE)).toBe(true);
    await setting(false);
    expect(await recordFeature('page:mcp', 'web')).toBe(false);
    expect(Object.values(days())).toEqual([{ 'page:mcp': { web: 1 } }]);
    await clearFeatureUse();
    expect(existsSync(FEATURE_USE_FILE)).toBe(false);
  });
});
