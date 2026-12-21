import path from 'node:path';
import { z } from 'zod';
import { readJsonSync, jsonFile } from '../../../../shared/node/json.js';
import type { RouterChoice, RouterSettings } from '../../../../shared/workspace/openrouter.js';
import { STATE_DIR } from '../../config.js';
import { catalog, modelId, resolveModel } from './catalog.js';

const file = path.join(STATE_DIR, 'openrouter-private', 'settings.json');
const choice = z.object({ id: modelId, billing: z.enum(['free', 'paid', 'manual']) }).strict();
const schema = z
  .object({
    key: z
      .string()
      .regex(/^[!-~]{1,4096}$/)
      .nullable(),
    favorites: z.array(modelId).max(500),
    selection: choice.nullable(),
  })
  .strict();
const empty = { key: null, favorites: [], selection: null };
const store = jsonFile<z.infer<typeof schema>>(file, empty, { mode: 0o600 });
const read = () => schema.parse(readJsonSync(file, empty));
function view({ key, favorites, selection }: z.infer<typeof schema>): RouterSettings {
  return { hasKey: Boolean(key), favorites, selection };
}

export function configured() {
  try {
    const saved = read();
    return Boolean(saved.key && saved.selection);
  } catch {
    return false;
  }
}

export function explicitChoice(value: string) {
  const split = value.indexOf(':');
  const parsed = choice.safeParse({ billing: value.slice(0, split), id: value.slice(split + 1) });
  if (!parsed.success) throw new Error('Select an OpenRouter model and confirm billing');
  return turnChoice(parsed.data);
}

export const nativeSettings = {
  async view(refresh = false) {
    return { ...view(read()), catalog: await catalog(refresh) };
  },
  async save(body: Record<string, unknown>) {
    const patch = schema.partial().safeParse(body);
    if (!patch.success) throw new Error('Invalid OpenRouter settings');
    if (patch.data.selection) resolveModel(patch.data.selection, await catalog(true));
    return view(
      await store.update((current) => {
        const next = { ...schema.parse(current), ...patch.data };
        next.favorites = [...new Set(next.favorites)];
        return next;
      }),
    );
  },
};

export function turnChoice(explicit?: RouterChoice) {
  const saved = read();
  if (!saved.key) throw new Error('OpenRouter key required');
  return choice.parse(explicit ?? saved.selection);
}

export async function requestModel(selected: RouterChoice, signal: AbortSignal) {
  const snapshot = await catalog(true, signal);
  signal.throwIfAborted();
  if (!read().key) throw new Error('OpenRouter key required');
  return resolveModel(selected, snapshot);
}

export function completion(body: string, signal: AbortSignal) {
  const key = read().key;
  if (!key) throw new Error('OpenRouter key required');
  return fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    redirect: 'error',
    signal,
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body,
  });
}
