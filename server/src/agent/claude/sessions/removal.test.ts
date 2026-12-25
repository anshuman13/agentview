import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dir, '../../../../..');
const DIRS = ['server/src', 'assistant/src', 'shared'];
const CALL = /\b(deleteSession|removeClaude|removeChat|deleteChats|deleteOld|store\.remove)\(/g;

// Your Delete and Delete all, and the clean-up of chats archived for a week, are the only removers. All of it goes through
// removeChat.
const ALLOWED: Record<string, string[]> = {
  'server/src/agent/claude/sessions/remove.ts': ['removeClaude'],
  'server/src/agent/claude/strategy.ts': ['removeClaude'],
  'server/src/host/main.ts': ['deleteChats', 'deleteOld'],
  'server/src/host/remove/remove.ts': ['removeChat', 'store.remove', 'removeChat'],
};

const files = (dir: string): string[] =>
  readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' ? [] : files(rel);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [rel] : [];
  });

const removers = (src: string) => [...src.matchAll(CALL)].map((m) => m[1]);

describe('chat removal', () => {
  it('has no caller beyond Delete, Delete all and the clean-up', () => {
    const found = Object.fromEntries(
      DIRS.flatMap(files).flatMap((f) => {
        const calls = removers(readFileSync(path.join(ROOT, f), 'utf8'));
        return calls.length ? [[f, calls]] : [];
      }),
    );
    expect(found).toEqual(ALLOWED);
  });
});
