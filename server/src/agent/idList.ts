import os from 'node:os';
import path from 'node:path';
import { failed, jsonFile } from '../../../shared/node/json.js';

// A list of session ids in ~/.mekk, the newest first, with the route that reads and changes it.
export function idList(name: string) {
  const store = jsonFile<string[]>(path.join(os.homedir(), '.mekk', name), []);
  const add = async (id: string) => {
    await store.update((list) => (list.includes(id) ? list : [id, ...list]));
  };
  const drop = async (...ids: string[]) => {
    await store.update((list) => (list.some((x) => ids.includes(x)) ? list.filter((x) => !ids.includes(x)) : list));
  };
  const route = async (method: string, id: string | null): Promise<{ status: number; body: unknown }> => {
    if (method === 'GET') return { status: 200, body: await store.read() };
    if (method !== 'POST' && method !== 'DELETE') return failed(405, 'method not allowed');
    if (!id) return failed(400, 'id is required');
    await (method === 'POST' ? add(id) : drop(id));
    return { status: 200, body: { ok: true } };
  };
  return { list: () => store.read(), add, drop, route };
}
