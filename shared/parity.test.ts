import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FEATURE_IDS } from './workspace/featureUse';
import list from './parity.json';

type Entry = { id: string; side: 'web' | 'android'; reason: string };

function parity(webIds: Set<string>, androidIds: Set<string>, entries: Entry[]): string[] {
  const out: string[] = [];
  for (const [side, ids] of [
    ['web', webIds],
    ['android', androidIds],
  ] as const) {
    for (const id of ids) if (!FEATURE_IDS.has(id)) out.push(`${id} on ${side} is not in FEATURES`);
  }
  const listed = new Map(entries.map((e) => [e.id, e]));
  for (const id of new Set([...webIds, ...androidIds])) {
    const web = webIds.has(id);
    if (web === androidIds.has(id)) continue;
    if (!listed.has(id)) out.push(`Add ${id} to ${web ? 'Android' : 'web'}, or to parity.json with a reason`);
  }
  for (const e of entries) {
    const web = webIds.has(e.id);
    const android = androidIds.has(e.id);
    if (web === android) out.push(`${e.id} is on ${web ? 'both sides' : 'neither side'}, remove it from parity.json`);
    else if ((e.side === 'web') !== web) out.push(`${e.id} is listed as ${e.side} only but is on the other side`);
  }
  return out;
}

const root = join(import.meta.dir, '..');

function scan(dir: string, pattern: RegExp): Set<string> {
  const ids = new Set<string>();
  const walk = (d: string) => {
    for (const f of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, f.name);
      if (f.isDirectory()) {
        if (f.name !== 'test') walk(p);
      } else if (!/\.test\./.test(f.name)) for (const m of readFileSync(p, 'utf8').matchAll(pattern)) ids.add(m[1]);
    }
  };
  walk(join(root, dir));
  return ids;
}

describe('parity', () => {
  const entry = { id: 'sheet:needsYou', side: 'web' as const, reason: 'x' };
  it('fails an id on one side that is not listed', () => {
    expect(parity(new Set(['sheet:needsYou']), new Set(), [])).toEqual([
      'Add sheet:needsYou to Android, or to parity.json with a reason',
    ]);
    expect(parity(new Set(['sheet:needsYou']), new Set(), [entry])).toEqual([]);
  });
  it('fails a listed id that is on both sides, neither side or the other side', () => {
    expect(parity(new Set(['sheet:needsYou']), new Set(['sheet:needsYou']), [entry]).length).toBe(1);
    expect(parity(new Set(), new Set(), [entry]).length).toBe(1);
    expect(parity(new Set(), new Set(['sheet:needsYou']), [entry]).length).toBe(1);
  });
  it('fails an id that is not in FEATURES', () => {
    expect(parity(new Set(['sheet:nope']), new Set(['sheet:nope']), [])).toHaveLength(2);
  });
  it('holds for the real sources', () => {
    const web = scan('web/src', /\btrack\(\s*'([^'$]+)'\s*[,)]/g);
    const android = scan('android/app/src/main', /\btrack\(\s*"([^"$]+)"\s*[,)]/g);
    expect(parity(web, android, list as Entry[])).toEqual([]);
  });
});

// Fixtures only the web suite reads, each with why Android has no matching logic.
const WEB_ONLY_FIXTURES: Record<string, string> = {
  'diagram-changes': 'Android only renders diagrams; the change summary between versions is a web view',
  'diagram-prompt': 'the "draw a diagram" prompt is sent from the web composer only',
  'handoff-text': 'handing a chat off to a new one is a web chat menu action',
  'ib-connector': 'connector answers are parsed in shared/finance on the hub; Android gets parsed rows',
  'proposal-gate': 'the gate runs on the hub when a claim is proposed; no client logic',
  'ask-parts': 'Android dropped the Reply queue (thread tasks); web keeps it until its Tasks half lands',
  'ask-rows': 'Android dropped the Reply queue (thread tasks); web keeps it until its Tasks half lands',
  'brief-bullets': 'Android dropped Needs you; web keeps the brief bullet parser until its Tasks half lands',
  'ignored-today': 'Android dropped the Needs you sheet; web keeps it until its Tasks half lands',
  'folder-badge': 'Android Sessions shows project groups without repo rows (S2); web keeps the badge until its rows go',
  'unassigned-dropped': 'Android Tasks has no Unassigned section; web keeps it until its Tasks half lands',
  'unassigned-groups': 'Android Tasks has no Unassigned section; web keeps it until its Tasks half lands',
};

function fixtureParity(names: string[], web: string, android: string, webOnly: Record<string, string>): string[] {
  const used = (text: string, name: string) =>
    text.includes(`'${name}'`) || text.includes(`"${name}"`) || text.includes(`${name}.json`);
  const out: string[] = [];
  for (const name of names) {
    const w = used(web, name);
    const a = used(android, name);
    if (!w) out.push(`${name} is not read by any web or shared test`);
    if (name in webOnly) {
      if (a) out.push(`${name} has an Android test, remove it from WEB_ONLY_FIXTURES`);
    } else if (!a) out.push(`${name} is not read by any Android test; add one or list it in WEB_ONLY_FIXTURES`);
  }
  for (const name of Object.keys(webOnly)) if (!names.includes(name)) out.push(`${name} is not a fixture`);
  return out;
}

function readAll(dir: string, keep: (name: string) => boolean): string {
  const parts: string[] = [];
  const walk = (d: string) => {
    for (const f of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, f.name);
      if (f.isDirectory()) {
        if (f.name !== 'node_modules') walk(p);
      } else if (keep(f.name)) parts.push(readFileSync(p, 'utf8'));
    }
  };
  walk(join(root, dir));
  return parts.join('\n');
}

describe('fixture parity', () => {
  it('fails a fixture missing from either suite, unless listed as web only', () => {
    expect(fixtureParity(['a'], "cases('a')", 'fixture("a")', {})).toEqual([]);
    expect(fixtureParity(['a'], "cases('a')", '', {})).toHaveLength(1);
    expect(fixtureParity(['a'], '', 'File("x/a.json")', {})).toHaveLength(1);
    expect(fixtureParity(['a'], "cases('a')", '', { a: 'x' })).toEqual([]);
  });
  it('fails a web-only entry that gained an Android test or is not a fixture', () => {
    expect(fixtureParity(['a'], "cases('a')", 'fixture("a")', { a: 'x' })).toHaveLength(1);
    expect(fixtureParity([], '', '', { a: 'x' })).toHaveLength(1);
  });
  it('holds for the real fixtures', () => {
    const names = readdirSync(join(root, 'shared/fixtures'))
      .filter((f) => f.endsWith('.json'))
      .map((f) => f.slice(0, -5));
    const isTest = (f: string) => /\.test\.tsx?$/.test(f);
    const web = readAll('web/src', isTest) + readAll('shared', isTest);
    const android = readAll('android/app/src/test', (f) => f.endsWith('.kt'));
    expect(fixtureParity(names, web, android, WEB_ONLY_FIXTURES)).toEqual([]);
  });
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
