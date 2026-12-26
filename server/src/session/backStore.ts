import { rmSync } from 'node:fs';
import path from 'node:path';
import type { BackPoint } from '../agent/types.js';
import { readJsonSync, writeJsonSync } from '../../../shared/node/json.js';
import { STATE_DIR } from '../config.js';
import type { KeptFile } from '../workspace/kept/files.js';

// A chat that went back and has not gone on from there: the message, when it was sent, and what Undo needs.
export type WentBack = { point: BackPoint; text: string; at: number; id: string; files: KeptFile[] };

const DIR = path.join(STATE_DIR, 'back');
const fileOf = (session: string) => path.join(DIR, `${session}.json`);

export const backStore = {
  read: (session: string) => readJsonSync<WentBack | null>(fileOf(session), null),
  keep: (session: string, kept: WentBack) => writeJsonSync(fileOf(session), kept),
  forget: (sessions: string[]) => {
    for (const s of sessions) rmSync(fileOf(s), { force: true });
  },
};
