import path from 'node:path';
import { jsonFile } from '../../../shared/node/json.js';
import { withoutKeys } from '../../../shared/util.js';
import { STATE_DIR } from '../config.js';

// The sessions of build tasks. They open from their build, so the chat list leaves them out.
type TaskSessions = Record<string, { build: string; at: number }>;

const store = jsonFile<TaskSessions>(path.join(STATE_DIR, 'task-sessions.json'), {});

export const taskSessions = () => store.read();

export const noteTaskSession = (id: string, build: string, at = Date.now()) =>
  store.update((all) => (all[id] ? all : { ...all, [id]: { build, at } }));

export const forgetTaskSessions = (ids: string[]) => store.update((all) => withoutKeys(all, ids));
