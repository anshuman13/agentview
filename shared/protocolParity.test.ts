import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FEATURE_IDS } from './workspace/featureUse';

const root = join(import.meta.dir, '..');

function readAll(dir: string, keep: (name: string) => boolean): string {
  const files = readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' });
  return files
    .filter((f) => keep(f) && !f.includes('node_modules'))
    .map((f) => readFileSync(join(root, dir, f), 'utf8'))
    .join('\n');
}

it('counts only features on Android that FEATURES lists', () => {
  const source = readAll('android/app/src/main', (f) => f.endsWith('.kt'));
  const ids = [...source.matchAll(/\btrack\(\s*"([^"$]+)"\s*[,)]/g)].map((m) => m[1]);
  expect(ids.length).toBeGreaterThan(0);
  expect(ids.filter((id) => !FEATURE_IDS.has(id))).toEqual([]);
});

it('has a suite for every shared fixture', () => {
  const tests =
    readAll('android/app/src/test', (f) => f.endsWith('.kt')) +
    readAll('desktop', (f) => !f.startsWith('target') && f.endsWith('.rs')) +
    ['shared', 'server', 'assistant'].map((d) => readAll(d, (f) => f.endsWith('.test.ts'))).join('\n');
  const names = readdirSync(join(root, 'shared/fixtures')).flatMap((f) =>
    f.endsWith('.json') ? [f.slice(0, -5)] : [],
  );
  const used = (name: string) => [`'${name}'`, `"${name}"`, `${name}.json`].some((s) => tests.includes(s));
  expect(names.filter((name) => !used(name))).toEqual([]);
});

function protocolParity(protocolTs: string, protocolKt: string): string[] {
  const union = protocolTs.slice(protocolTs.indexOf('export type ServerMessage =')).split('\n\n')[0];
  const sent = new Set([...union.matchAll(/type: '(\w+)'/g)].map((m) => m[1]));
  const start = protocolKt.indexOf('fun parseMessage(');
  const body = protocolKt.slice(start, protocolKt.indexOf('\n}\n', start));
  const branches = [...body.matchAll(/^\s*"(\w+)" ->/gm)].map((m) => m[1]);
  const ignoredList = protocolKt.match(/IGNORED = setOf\(([^)]*)\)/)?.[1] ?? '';
  const ignored = [...ignoredList.matchAll(/"(\w+)"/g)].map((m) => m[1]);
  const out: string[] = [];
  for (const t of sent)
    if (!branches.includes(t) && !ignored.includes(t)) out.push(`${t} has no parseMessage branch or IGNORED entry`);
  for (const t of branches)
    if (!sent.has(t)) out.push(`parseMessage has a branch for ${t}, which the server never sends`);
  for (const t of ignored) {
    if (!sent.has(t)) out.push(`IGNORED lists ${t}, which the server never sends`);
    if (branches.includes(t)) out.push(`${t} is in IGNORED and has a branch`);
  }
  return out;
}

describe('protocol parity', () => {
  const ts =
    "export type ServerMessage =\n  | { type: 'a' }\n  | { type: 'b'; x: 'tool' | 'watcher' };\n\nexport type X = { type: 'c' };";
  const kt = (ignored: string, branches: string) =>
    `internal val IGNORED = setOf(${ignored})\n\nfun parseMessage(data: String): ServerMessage {\n    return when (t) {\n${branches}        else -> Other\n    }\n}\n`;
  it('passes when branches and IGNORED cover the union', () => {
    expect(protocolParity(ts, kt('"b"', '        "a" -> A\n'))).toEqual([]);
  });
  it('fails a missing type, a stale IGNORED entry and a stale branch', () => {
    expect(protocolParity(ts, kt('', '        "a" -> A\n'))).toHaveLength(1);
    expect(protocolParity(ts, kt('"b", "gone"', '        "a" -> A\n'))).toHaveLength(1);
    expect(protocolParity(ts, kt('"b"', '        "a" -> A\n        "gone" -> G\n'))).toHaveLength(1);
  });
  it('holds for shared/protocol.ts and net/Protocol.kt', () => {
    const kotlin = readFileSync(
      join(root, 'android/app/src/main/kotlin/no/pradhan/agentview/nativeapp/net/Protocol.kt'),
      'utf8',
    );
    expect(protocolParity(readFileSync(join(root, 'shared/protocol.ts'), 'utf8'), kotlin)).toEqual([]);
  });
});
