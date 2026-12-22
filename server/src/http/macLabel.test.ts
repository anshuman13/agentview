import { readFileSync, writeFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'bun:test';
import type { z } from 'zod';
import { SETTINGS_FILE, loadSettings, saveSettings } from '../settings.js';
import { thisMac } from './macs.js';
import { systemRoutes } from './openRoutes.js';
import type { Ctx, RouteDeps } from './routeTypes.js';

const routes = systemRoutes({
  networkInterfaces: () => ({}),
  chats: () => new Map(),
  allowedPeer: () => false,
  PORT: 7777,
} as unknown as RouteDeps);

const connect = async () =>
  (
    (await routes['ANY /api/connect'].run({
      req: new Request('http://localhost:7777/api/connect?peer=1'),
      url: new URL('http://localhost:7777/api/connect?peer=1'),
      ip: '127.0.0.1',
    } as unknown as Ctx)) as { hostname: string }
  ).hostname;

const post = (macLabel: unknown) =>
  routes['POST /api/settings'].run({ body: { macLabel } } as Ctx) as Promise<{ status?: number; macLabel?: string }>;

describe('Mac label', () => {
  it('a save may name one setting only', () => {
    const accepts = (route: string, body: object) => (routes[route].body as z.ZodType).safeParse(body).success;
    expect(accepts('POST /api/settings', { macLabel: 'Studio' })).toBe(true);
    expect(accepts('POST /api/settings', { defaultProvider: 'claude' })).toBe(true);
    expect(accepts('POST /api/openrouter', { key: 'k' })).toBe(true);
  });

  afterEach(() => saveSettings({ ...loadSettings(), macLabel: '' }));

  it('refuses to save over a settings file that does not parse', async () => {
    const saved = readFileSync(SETTINGS_FILE, 'utf8');
    writeFileSync(SETTINGS_FILE, '{"owner": "x", "hubUrl"');
    const reply = await post('Studio').catch((err: Error) => ({ status: 500, error: err.message }));
    const after = readFileSync(SETTINGS_FILE, 'utf8');
    writeFileSync(SETTINGS_FILE, saved);
    expect(after).toBe('{"owner": "x", "hubUrl"');
    expect(reply.status).toBe(500);
  });

  it('connect answers the trimmed label, read on each request, and the hostname once cleared', async () => {
    await saveSettings({ ...loadSettings(), macLabel: '  Studio  ' });
    expect(await connect()).toBe('Studio');
    await saveSettings({ ...loadSettings(), macLabel: 'Desk' });
    expect(await connect()).toBe('Desk');
    await saveSettings({ ...loadSettings(), macLabel: '' });
    expect(await connect()).toBe(thisMac);
  });

  it('saves up to 64 characters trimmed, clears on empty, refuses the rest without writing', async () => {
    const max = 'a'.repeat(64);
    expect(await post(` ${max} `)).toMatchObject({ macLabel: max });
    expect(loadSettings().macLabel).toBe(max);
    const before = readFileSync(SETTINGS_FILE, 'utf8');
    for (const bad of ['a'.repeat(65), 'two\nlines', 42, null]) {
      expect(await post(bad)).toMatchObject({ status: 400 });
      expect(readFileSync(SETTINGS_FILE, 'utf8')).toBe(before);
    }
    expect(await post('')).toMatchObject({ macLabel: '' });
    expect(await connect()).toBe(thisMac);
  });
});
