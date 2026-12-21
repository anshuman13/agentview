import { expect, test, spyOn } from 'bun:test';
import { statSync } from 'node:fs';
import path from 'node:path';
import { STATE_DIR } from '../../config.js';
import { resolveModel } from './catalog.js';
import { nativeSettings, requestModel, turnChoice } from './settings.js';

const free = { id: 'sample/chat:free', billing: 'free' } as const;
const paid = { id: 'deepseek/deepseek-v4.1-flash', billing: 'paid' } as const;
const manual = { id: 'vendor/unlisted', billing: 'manual' } as const;
const zero = { prompt: '0', completion: '0' };
const data = [free.id, paid.id, 'mistralai/mistral-5-flash'].map((id, i) => ({
  id,
  context_length: 4096,
  supported_parameters: ['tools'],
  pricing: i ? { ...zero, prompt: '0.001', overrides: [{ min_prompt_tokens: 1000, prompt: '0.002' }] } : zero,
}));

test('native settings pin billing and refresh the public catalog without credentials', async () => {
  const key = 'sentinel-secret-123';
  const api = spyOn(globalThis, 'fetch').mockImplementation(
    Object.assign(async () => Response.json({ data }), { preconnect: fetch.preconnect }),
  );
  try {
    expect(() => turnChoice()).toThrow('key required');
    const saved = await nativeSettings.save({ selection: free, key, favorites: [paid.id, paid.id, manual.id] });
    expect(saved).toEqual({ hasKey: true, selection: free, favorites: [paid.id, manual.id] });
    expect(statSync(path.join(STATE_DIR, 'openrouter-private/settings.json')).mode & 0o777).toBe(0o600);
    expect(turnChoice()).toEqual(free);
    expect(turnChoice(paid)).toEqual(paid);
    const snapshot = (await nativeSettings.view()).catalog;
    expect(api).toHaveBeenCalledTimes(1);
    expect(snapshot.models.map((m) => m.billing)).toEqual(['free', 'paid', 'paid']);
    expect(resolveModel(free, snapshot)).toMatchObject({ tools: true, context: 4096 });
    expect(resolveModel(paid, snapshot)).toMatchObject(paid);
    expect(resolveModel(manual, snapshot)).toMatchObject({ tools: false, billing: 'unknown' });
    for (const invalid of [
      null,
      { ...paid, id: manual.id },
      { ...free, id: paid.id },
      { ...manual, id: paid.id },
      { ...free, id: 'missing/id:free' },
    ]) {
      expect(() => resolveModel(invalid, snapshot)).toThrow();
    }
    expect(() => resolveModel(free, { ...snapshot, fetchedAt: Date.now() - 300000 })).toThrow();
    const signal = new AbortController().signal;
    for (const rows of [data.slice(1), [{ ...data[0], pricing: { ...zero, request: '0.1' } }], [{ id: free.id }], []]) {
      api.mockResolvedValueOnce(Response.json({ data: rows }));
      await expect(requestModel(free, signal)).rejects.toThrow();
    }
    api.mockRejectedValueOnce(new Error(key));
    const offline = await nativeSettings.view(true);
    expect(offline.catalog.stale).toBe(true);
    expect(() => resolveModel(manual, offline.catalog)).toThrow();
    expect(JSON.stringify([offline, api.mock.calls])).not.toContain(key);
    for (const [url, options] of api.mock.calls) {
      expect(url).toBe('https://openrouter.ai/api/v1/models');
      expect(options?.redirect).toBe('error');
      expect(options?.headers).toBeUndefined();
    }
    await nativeSettings.save({ key: 'replacement' });
    expect(await nativeSettings.save({ key: null })).toEqual({ ...saved, hasKey: false });
    expect(() => turnChoice(paid)).toThrow('key required');
  } finally {
    api.mockRestore();
  }
});
