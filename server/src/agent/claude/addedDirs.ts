import os from 'node:os';
import path from 'node:path';
import { jsonFile, readJsonSync } from '../../../../shared/node/json.js';
import { withoutKeys } from '../../../../shared/util.js';

// The folders added to each Claude session or Codex thread besides its own, by session id.
const FILE = path.join(os.homedir(), '.mekk', 'added-dirs.json');
const store = jsonFile<Record<string, string[]>>(FILE, {});

export const addedDirs = (sessionId: string | null | undefined): string[] =>
  sessionId ? (readJsonSync<Record<string, string[]>>(FILE, {})[sessionId] ?? []) : [];

export const saveAddedDirs = (sessionId: string, dirs: string[]) =>
  store.update((map) => (dirs.length ? { ...map, [sessionId]: dirs } : withoutKeys(map, [sessionId])));
