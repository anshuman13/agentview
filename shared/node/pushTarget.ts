import os from 'node:os';
import path from 'node:path';
import { jsonFile, readJson } from './json.js';
import type { PushKeys } from './webPush.js';

// Where the phone receives pushes. The endpoint and the keys are secrets: they never go into a log, an error or an answer.
// `origin` is this Mac's address as the phone knows it, sent back inside each push.
export type PushTarget = PushKeys & { endpoint: string; origin: string };

// Mordin sets its own file, since on its Mac it shares ~/.mekk with the server.
let file = path.join(os.homedir(), '.mekk/push.json');
export const setPushFile = (f: string) => {
  file = f;
};

const store = jsonFile<PushTarget | null>(() => file, null, { mode: 0o600 });

// Read on every push: the agent host sends chat pushes, while the API server takes the registration.
export const readTarget = () => readJson<Partial<PushTarget> | null>(file, null);

export const saveTarget = (t: PushTarget) => store.update(() => t);

// Only the endpoint that is still stored is removed, so an old one cannot take a newer registration away.
export async function dropTarget(endpoint: string) {
  let dropped = false;
  await store.update((cur) => {
    dropped = cur?.endpoint === endpoint;
    return dropped ? null : cur;
  });
  return dropped;
}
