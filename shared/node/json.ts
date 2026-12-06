import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pidLock } from './pidLock.js';

// Every state file is written through here. `bun test` started outside the folders whose bunfig preloads
// test-setup.ts keeps the real HOME, and the tests would rewrite and delete live state: refuse to load instead.
if (/\.test\.tsx?$/.test(process.argv[1] ?? '') && os.homedir() === os.userInfo().homedir) {
  throw new Error(
    'Tests are using the real home folder: run bun test from the repo root, server/, web/, shared/ or assistant/',
  );
}

// Written to a temp file and renamed over the old one, so a crash or a second writer never leaves half a file.
const tmpOf = (file: string) => `${file}.${process.pid}.${randomUUID()}.tmp`;

export async function writeJson(file: string, data: unknown, opts: { pretty?: boolean; mode?: number } = {}) {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = tmpOf(file);
  try {
    await writeFile(tmp, JSON.stringify(data, null, opts.pretty ? 2 : undefined) + (opts.pretty ? '\n' : ''), {
      mode: opts.mode,
    });
    await rename(tmp, file);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}

export function writeJsonSync(file: string, data: unknown) {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = tmpOf(file);
  try {
    writeFileSync(tmp, JSON.stringify(data));
    renameSync(tmp, file);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

export const readJson = <T>(file: string, fallback: T): Promise<T> =>
  readFile(file, 'utf8')
    .then(JSON.parse)
    .catch(() => fallback);

// What an update starts from: the fallback only when the file is missing. An unparseable file is copied aside to
// `<file>.bad-<time>` first, and any other read error throws, so a store is never replaced by its empty default.
async function readForUpdate<T>(file: string, fallback: T): Promise<T> {
  let raw: string;
  try {
    raw = await readFile(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
    throw err;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    await copyFile(file, `${file}.bad-${Date.now()}`);
    return fallback;
  }
}

const LOCK_WAIT_MS = 5000;

// Holds `<file>.lock` around f. A lock held by a live pid is waited on, up to a limit, then the update fails
// instead of writing without it; a lock left by a dead pid is taken over.
async function withFileLock<R>(file: string, f: () => Promise<R>): Promise<R> {
  await mkdir(path.dirname(file), { recursive: true });
  const lock = pidLock(`${file}.lock`);
  const until = Date.now() + LOCK_WAIT_MS;
  while (!lock.lock()) {
    if (Date.now() > until) throw new Error(`${file} is locked by another process`);
    await new Promise((r) => setTimeout(r, 5));
  }
  try {
    return await f();
  } finally {
    lock.unlock();
  }
}

export function jsonFile<T>(file: string, fallback: T) {
  let lock: Promise<unknown> = Promise.resolve();
  const serial = <R>(f: () => Promise<R>): Promise<R> => {
    const run = lock.then(f, f);
    lock = run.catch(() => undefined);
    return run;
  };
  // `serial` orders writes in this process; the lock file orders them across processes (API server, agent host).
  const locked = <R>(f: () => Promise<R>) => serial(() => withFileLock(file, f));
  return {
    read: () => serial(() => readJson<T>(file, fallback)),
    clear: () => locked(() => rm(file, { force: true })),
    update: (fn: (cur: T) => T | Promise<T>) =>
      locked(async () => {
        const cur = await readForUpdate(file, fallback);
        const next = await fn(cur);
        if (next !== cur) await writeJson(file, next, { pretty: true });
        return next;
      }),
  };
}

export function readJsonSync<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

// A route's error reply.
export const failed = (status: number, error: string) => ({ status, body: { error } });

// A frame that is not a JSON object is ignored, so null or a bare number cannot throw in a handler.
export function parseFrame<T extends object>(raw: unknown): T | null {
  try {
    const m: unknown = JSON.parse(String(raw));
    return m && typeof m === 'object' && !Array.isArray(m) ? (m as T) : null;
  } catch {
    return null;
  }
}
