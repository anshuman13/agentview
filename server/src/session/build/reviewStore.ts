import { rmSync } from 'node:fs';
import path from 'node:path';
import type { ChatEvent } from '../../../../shared/protocol.js';
import { readJsonSync, writeJsonSync } from '../../../../shared/node/json.js';
import { STATE_DIR } from '../../config.js';
import { log } from '../../log.js';

// A file's text before the turn: null when it did not exist, binary when it cannot be read as text.
export type Before = { text: string | null; binary?: boolean };
// A review card with what Undo needs: the folder its files are in, and their texts from before the turn. copy: whose
// copy of the undone changes it is, and which changes of each file are in it.
export type Reviewed = {
  event: Extract<ChatEvent, { kind: 'review' }>;
  dir: string;
  texts: Record<string, string>;
  copy?: { owner: string; marks: Record<string, number[]> };
};
export type Kept = { on: boolean; reviews: Reviewed[] };
// The files a turn that has not ended changed so far.
export type OpenTurn = { dir: string; before: Record<string, Before> };

const DIR = path.join(STATE_DIR, 'reviews');
const keptFile = (session: string) => path.join(DIR, `${session}.json`);
// Apart from the reviews, so an edit does not write those again.
const turnFile = (session: string) => path.join(DIR, `${session}.turn.json`);

// An edit goes on when its text cannot be saved; only Undo after a restart is lost.
function save(file: string, data: unknown) {
  try {
    if (data) writeJsonSync(file, data);
    else rmSync(file, { force: true });
  } catch (err) {
    log('chat', 'could not save what a review needs', err);
  }
}

export const reviewStore = {
  read: (session: string) => ({
    kept: readJsonSync<Kept>(keptFile(session), { on: false, reviews: [] }),
    turn: readJsonSync<OpenTurn | null>(turnFile(session), null),
  }),
  keep: (session: string, kept: Kept) => save(keptFile(session), (kept.on || kept.reviews.length) && kept),
  keepTurn: (session: string, turn: OpenTurn | null) => save(turnFile(session), turn),
  forget: (sessions: string[]) => {
    for (const s of sessions) for (const file of [keptFile(s), turnFile(s)]) rmSync(file, { force: true });
  },
};
