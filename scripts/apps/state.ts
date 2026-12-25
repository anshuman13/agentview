// What this worktree's launch started, kept in a file so that the next call finds it.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Proc } from './processes';

export const REPO = path.resolve(import.meta.dir, '../..');
// Outside the worktree: its .mekk folder is the main checkout's.
export const CACHE = path.join(os.homedir(), 'Library/Caches/agentview-launch');
const name = `${path.basename(REPO)}-${createHash('sha256').update(REPO).digest('hex').slice(0, 8)}`;
export const DIR = path.join(CACHE, name);
const FILE = path.join(DIR, 'state.json');

export type Ports = { port: number; mac: number; phone: number };

// `build` is the hash of the binary or APK that runs.
export type Launched = {
  // Its own port, for the states, and the one each app talks to.
  stub?: Proc & Ports;
  mac?: Proc & { bridge: number; build: string };
  emulator?: Proc & { port: number };
  phone?: { bridge: number; build: string };
};

export const load = (): Launched => (existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {});

export function save(launched: Launched) {
  mkdirSync(DIR, { recursive: true });
  // Whole or not at all, or a call that is cut off would lose the process ids.
  writeFileSync(`${FILE}.new`, JSON.stringify(launched, null, 1));
  renameSync(`${FILE}.new`, FILE);
}

export const forget = () => rmSync(DIR, { recursive: true, force: true });

export const buildOf = async (file: string) => Bun.hash(await Bun.file(file).bytes()).toString(36);
