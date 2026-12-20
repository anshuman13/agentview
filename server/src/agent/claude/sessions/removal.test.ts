import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dir, '../../../../..');
const DIRS = ['server/src', 'assistant/src', 'shared'];
const CALL = /\b(removeSession|removeChat|deleteSession)\(/g;

// The user's Delete (openRoutes), the week-idle auto-archive and the Bin's expiry or Empty (bin.ts, through pins.ts)
// are the only removers.
const ALLOWED: Record<string, string[]> = {
  'server/src/agent/claude/sessions/autoArchive.ts': ['removeChat'],
  'server/src/agent/claude/sessions/bin.ts': ['deleteSession', 'deleteSession'],
  'server/src/agent/claude/sessions/pins.ts': ['removeSession'],
  'server/src/http/openRoutes.ts': ['removeChat'],
};

const files = (dir: string): string[] =>
  readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' ? [] : files(rel);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [rel] : [];
  });

const removers = (src: string) => [...src.matchAll(CALL)].map((m) => m[1]);

describe('chat removal', () => {
  it('finds a call', () => {
    expect(removers('await removeChat(id, false);\nconst removeSession = async (id) => 1;')).toEqual(['removeChat']);
  });

  it('has no caller beyond Delete, auto-archive and the Bin', () => {
    const found = Object.fromEntries(
      DIRS.flatMap(files).flatMap((f) => {
        const calls = removers(readFileSync(path.join(ROOT, f), 'utf8'));
        return calls.length ? [[f, calls]] : [];
      }),
    );
    expect(found).toEqual(ALLOWED);
  });
});
