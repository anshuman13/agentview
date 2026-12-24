import os from 'node:os';
import path from 'node:path';
import type { DrawAsk } from '../../../shared/build/design.js';
import { readJsonSync, writeJsonSync } from '../../../shared/node/json.js';

// The sketches a task's chat draws now, and those that failed, until they are drawn. The agent host writes the file and
// the API server reads it. They are not in the design's state, which a plan makes again.

// The `run` of a design that Draw one made.
export const BOARD_RUN = 'board';

// on: the version the notes are pinned on. from: the version to start from when that is an older one.
export type Ask = DrawAsk & { on?: number; from?: number };

export type Drawing = {
  card: string;
  cwd: string;
  slug: string;
  screen: string;
  version: number;
  ask: Ask;
  // Asked while this version is drawn, for the next one.
  waiting?: Ask;
  state: 'drawing' | 'failed';
  why?: string;
  chatId: string;
  // The first session of that chat, once it has one.
  session?: string;
  // The id of the message that asked for it.
  message: string;
};

type Place = Pick<Drawing, 'cwd' | 'slug' | 'screen'>;

const FILE = path.join(os.homedir(), '.mekk', 'board-drawings.json');

export function readDrawings(): Drawing[] {
  const saved = readJsonSync<unknown>(FILE, []);
  return Array.isArray(saved) ? saved : [];
}

const same = (a: Place, b: Place) => a.cwd === b.cwd && a.slug === b.slug && a.screen === b.screen;

export const findDrawing = (at: Place) => readDrawings().find((d) => same(d, at));

export const dropDrawing = (at: Place) =>
  writeJsonSync(
    FILE,
    readDrawings().filter((d) => !same(d, at)),
  );

export const saveDrawing = (drawing: Drawing) =>
  writeJsonSync(FILE, [...readDrawings().filter((d) => !same(d, drawing)), drawing]);

export function joined(a: Ask | undefined, b: Ask | undefined): Ask {
  if (!a || !b) return a ?? b ?? { text: '', notes: [] };
  const on = a.notes.length ? a.on : b.on;
  const from = b.from ?? a.from;
  return {
    text: [a.text, b.text].filter(Boolean).join('\n'),
    notes: [...a.notes, ...b.notes],
    ...(on && { on }),
    ...(from && { from }),
  };
}
