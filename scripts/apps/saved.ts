// The steps that Drive saved for Retest, a file for each name in this worktree.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { REPO, type Start } from './state';
import type { App } from './steps';
import { Usage } from './usage';

// git ignores it.
const FOLDER = path.join(REPO, '.retest');

// `answers` has one more than `steps`: the screen before the first.
export type Saved = { start: Start; apps: { app: App; steps: string[]; answers: string[][] }[] };

export function fileOf(name: string): string {
  if (!/^[\w-]+$/.test(name)) throw new Usage(`"${name}" is no name: use letters, digits, - and _`);
  return path.join(FOLDER, `${name}.json`);
}

export function writeSaved(name: string, saved: Saved) {
  mkdirSync(FOLDER, { recursive: true });
  writeFileSync(fileOf(name), JSON.stringify(saved, null, 1));
}

export function readSaved(name: string): Saved {
  const file = fileOf(name);
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
  const names = existsSync(FOLDER) ? readdirSync(FOLDER).map((f) => path.basename(f, '.json')) : [];
  const saved = names.length ? `saved are: ${names.join(', ')}` : 'save them with: bun scripts/apps.ts drive --save';
  throw new Error(`no steps saved as ${name}, ${saved}`);
}
