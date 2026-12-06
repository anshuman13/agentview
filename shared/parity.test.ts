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
