import os from 'node:os';
import path from 'node:path';
import { jsonFile, failed } from '../../../../../shared/node/json.js';

type TurnEnd = { at: number; failed?: true };
// Both are keyed by the chat's row: the first session of a chat split by /clear or run by a build.
export type Marks = { seen: Record<string, number>; ends: Record<string, TurnEnd> };

const file = (name: string) => path.join(os.homedir(), '.agentview', name);
const seenStore = jsonFile<Marks['seen']>(file('seen.json'), {});
const endStore = jsonFile<Marks['ends']>(file('turn-ends.json'), {});

export const readMarks = async (): Promise<Marks> => {
  const [seen, ends] = await Promise.all([seenStore.read(), endStore.read()]);
  return { seen, ends };
};

// A chat without an entry is never unseen, so older chats stay unmarked. Mark as unread sets the entry to 0.
export function isUnseen({ seen, ends }: Marks, row: string) {
  const at = seen[row];
  return at !== undefined && (at === 0 || (ends[row]?.at ?? 0) > at);
}

export const rowMark = (marks: Marks, row: string): { unseen?: true; failed?: true } => ({
  ...(isUnseen(marks, row) && { unseen: true }),
  ...(marks.ends[row]?.failed && { failed: true }),
});

export const markSeen = async (row: string, unread = false) => {
  await seenStore.update((map) => ({ ...map, [row]: unread ? 0 : Date.now() }));
};

// Your first message in a chat, so its end can be news on a device that never opened it.
export const markStarted = async (row: string) => {
  await seenStore.update((map) => (row in map ? map : { ...map, [row]: Date.now() }));
};

export const markTurnEnd = async (row: string, end: TurnEnd) => {
  await endStore.update((map) => ({ ...map, [row]: end }));
};

const without = <T>(map: Record<string, T>, id: string) => {
  if (!(id in map)) return map;
  const { [id]: _, ...rest } = map;
  return rest;
};

export const forgetMarks = async (id: string) => {
  await seenStore.update((map) => without(map, id));
  await endStore.update((map) => without(map, id));
};

export const seenRoute = async (
  method: string,
  row: string | null,
  unread = false,
): Promise<{ status: number; body: unknown }> => {
  if (method === 'GET') return { status: 200, body: (await readMarks()).seen };
  if (method !== 'POST') return failed(405, 'method not allowed');
  if (!row) return failed(400, 'id is required');
  await markSeen(row, unread);
  return { status: 200, body: { ok: true } };
};
