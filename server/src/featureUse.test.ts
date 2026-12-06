import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { FEATURE_USE_FILE, clearFeatureUse, featureUse, recordFeature, recordRoute } from './featureUse.js';
import { systemRoutes } from './http/openRoutes.js';
import type { Ctx, RouteDeps } from './http/routeTypes.js';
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

  it('adds one per post, refuses unknown ids', async () => {
    await setting(true);
    await recordRoute('page:mcp', 'web');
    expect(await recordRoute('page:mcp', 'web')).toEqual({ recorded: true });
    expect(await recordRoute('page:nope', 'web')).toMatchObject({ status: 400 });
    expect(await recordRoute(undefined, 'web')).toMatchObject({ status: 400 });
    expect(Object.values(days())).toEqual([{ 'page:mcp': { web: 2 } }]);
  });

  it('records each device and refuses any other client', async () => {
    await setting(true);
    for (const client of ['phone', 'web', 'desktop', 'desktop'])
      expect(await recordRoute('page:mcp', client)).toEqual({ recorded: true });
    const before = readFileSync(FEATURE_USE_FILE, 'utf8');
    for (const client of ['tablet', undefined, '', 3, 'unknown'])
      expect(await recordRoute('page:mcp', client)).toMatchObject({ status: 400 });
    expect(readFileSync(FEATURE_USE_FILE, 'utf8')).toBe(before);
    expect(Object.values(days())).toEqual([{ 'page:mcp': { phone: 1, web: 1, desktop: 2 } }]);
  });

  it('reads old counts without a device as unknown and keeps them on the next count', async () => {
    await setting(true);
    const now = new Date(2026, 10, 10, 12);
    writeFileSync(FEATURE_USE_FILE, JSON.stringify({ days: { '2026-11-10': { 'page:mcp': 3, 'tab:chat': 1 } } }));
    expect(await featureUse(now)).toEqual({
      days: { '2026-11-10': { 'page:mcp': 3, 'tab:chat': 1 } },
      clients: { '2026-11-10': { 'page:mcp': { unknown: 3 }, 'tab:chat': { unknown: 1 } } },
    });
    await recordFeature('page:mcp', 'phone', now);
    expect(days()['2026-11-10']).toEqual({ 'page:mcp': { unknown: 3, phone: 1 }, 'tab:chat': 1 });
    expect((await featureUse(now)).days).toEqual({ '2026-11-10': { 'page:mcp': 4, 'tab:chat': 1 } });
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

  it('hiding features keeps the known hideable ids once, and leaves featureUse alone', async () => {
    await setting(true);
    const post = (body: unknown) =>
      systemRoutes({} as RouteDeps)['POST /api/settings'].run({ body } as Ctx) as Promise<{
        hiddenFeatures: string[];
        featureUse: boolean;
      }>;
    const r = await post({ hiddenFeatures: ['page:mcp', 'page:mcp', 'page:nope', 'page:settings', 'tab:chat'] });
    expect(r).toMatchObject({ hiddenFeatures: ['page:mcp'], featureUse: true });
    expect(loadSettings().hiddenFeatures).toEqual(['page:mcp']);
    expect(await post({ hiddenFeatures: [] })).toMatchObject({ hiddenFeatures: [], featureUse: true });
    expect(await post({ hiddenFeatures: 'page:mcp' })).toMatchObject({ status: 400 });
    await saveSettings({ ...loadSettings(), hiddenFeatures: [] });
  });
});
