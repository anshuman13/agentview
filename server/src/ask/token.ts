import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { STATE_DIR } from '../config.js';

export const ASK_TOKEN_FILE = path.join(STATE_DIR, 'ask-token');

// Creates the token when missing: 32 random bytes as hex, mode 600. The wx flag keeps a concurrent start from
// overwriting a token another process just wrote. An existing file readable by others is tightened to 600.
export function ensureAskToken(file = ASK_TOKEN_FILE): string {
  try {
    writeFileSync(file, `${randomBytes(32).toString('hex')}\n`, { mode: 0o600, flag: 'wx' });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    if ((statSync(file).mode & 0o777) !== 0o600) chmodSync(file, 0o600);
  }
  return readFileSync(file, 'utf8').trim();
}

// Reads the token, rereading only when the file's mtime changes, so deleting and recreating it needs no restart.
// Null when the file is missing or empty: every ask is then refused.
export function tokenReader(file = ASK_TOKEN_FILE): () => string | null {
  let cached: { mtime: number; token: string | null } | null = null;
  return () => {
    let mtime: number;
    try {
      mtime = statSync(file).mtimeMs;
    } catch {
      cached = null;
      return null;
    }
    if (cached?.mtime !== mtime) cached = { mtime, token: readFileSync(file, 'utf8').trim() || null };
    return cached.token;
  };
}

const digest = (s: string) => createHash('sha256').update(s).digest();

// Constant-time check of an Authorization header against the token: both sides are hashed, so lengths match.
export function bearerMatches(header: string | null, token: string | null): boolean {
  if (!token || !header?.startsWith('Bearer ')) return false;
  return timingSafeEqual(digest(header.slice('Bearer '.length).trim()), digest(token));
}
