import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'bun:test';
import type { TsCall, TsProblem } from '../../../../shared/protocol.js';
import {
  ServerPool,
  TsServer,
  inlayPreferences,
  restart,
  serverFor,
  tsQuery,
  tsRequest,
  tsserverRuntime,
} from './tsserver.js';

const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'av-ts-')));
const lib = '/** Adds two numbers. */\nexport function add(a: number, b: number) {\n  return a + b;\n}\n';
const main = "import { add } from './lib';\n\nexport const sum = add(1, 2);\n";
writeFileSync(path.join(root, 'tsconfig.json'), '{"compilerOptions":{"strict":true,"noEmit":true}}');
writeFileSync(path.join(root, 'lib.ts'), lib);
writeFileSync(path.join(root, 'main.ts'), main);
mkdirSync(path.join(root, 'pkg'));
writeFileSync(path.join(root, 'pkg/two.ts'), 'export const two = 2;\n');
writeFileSync(path.join(root, 'usesPkg.ts'), "import { two } from './pkg/two';\n\nexport const four = two * 2;\n");
writeFileSync(path.join(root, 'unopened.ts'), "export const n: number = 'x';\n");

const server = new TsServer(root);
afterAll(() => {
  server.stop();
  rmSync(root, { recursive: true, force: true });
});

describe('tsQuery', () => {
  const callAt = main.indexOf('add(1');

  it('answers quickinfo with the type and docs', async () => {
    expect(await tsQuery(server, 'main.ts', main, 'quickinfo', callAt)).toEqual({
      info: { kind: 'alias', text: '(alias) add(a: number, b: number): number\nimport add', docs: 'Adds two numbers.' },
    });
  }, 30_000);

  it('finds the definition in the other file', async () => {
    expect(await tsQuery(server, 'main.ts', main, 'definition', callAt)).toEqual({
      spans: [{ path: 'lib.ts', line: 2, col: 17, endLine: 2, endCol: 20 }],
    });
  });

  it('highlights reads and writes of the symbol in this file', async () => {
    const text = 'let n = 1;\nn = n + 1;\n';
    expect(await tsQuery(server, 'box.ts', text, 'highlights', 4)).toEqual({
      highlights: [
        { from: 4, to: 5, write: true },
        { from: 11, to: 12, write: true },
        { from: 15, to: 16, write: false },
      ],
    });
  });

  it('links a JSX opening tag name with its closing one', async () => {
    const text = 'export const a = <div>hi</div>;\n';
    expect(await tsQuery(server, 'tag.tsx', text, 'linkedEditing', text.indexOf('div') + 1)).toEqual({
      ranges: [
        { from: 18, to: 21 },
        { from: 26, to: 29 },
      ],
    });
    expect(await tsQuery(server, 'tag.tsx', text, 'linkedEditing', text.indexOf('hi'))).toEqual({ ranges: [] });
  });

  it('finds the type definition and the implementations', async () => {
    const text =
      'interface Shape { area(): number }\nclass Sq implements Shape { area() { return 1; } }\nconst s: Shape = new Sq();\n';
    const r = await tsQuery(server, 'shape.ts', text, 'typeDefinition', text.indexOf('s:'));
    expect('spans' in r && r.spans.map((s) => s.line)).toEqual([1]);
    const i = await tsQuery(server, 'shape.ts', text, 'implementation', text.indexOf('Shape'));
    expect('spans' in i && i.spans.map((s) => s.line)).toEqual([2]);
  });

  it('lists the imports of a file', async () => {
    const r = await tsQuery(server, 'lib.ts', lib, 'fileReferences');
    expect('spans' in r && r.spans.map((s) => `${s.path}:${s.line}:${s.text}`)).toEqual([
      "main.ts:1:import { add } from './lib';",
    ]);
  });

  it('lists references across both files', async () => {
    const r = await tsQuery(server, 'lib.ts', lib, 'references', lib.indexOf('add'));
    expect('spans' in r && r.spans.map((s) => `${s.path}:${s.line}`).sort()).toEqual([
      'lib.ts:2',
      'main.ts:1',
      'main.ts:3',
    ]);
  });

  it('lists the callers and the calls of a function across both files', async () => {
    const [fn] = ((await tsQuery(server, 'lib.ts', lib, 'callHierarchy', lib.indexOf('add'))) as { calls: TsCall[] })
      .calls;
    expect(fn).toMatchObject({ name: 'add', path: 'lib.ts', line: 2, col: 17, count: 0 });
    const item = { path: fn.path, line: fn.line, col: fn.col };
    const callers = await tsQuery(
      server,
      'main.ts',
      main,
      'callsIncoming',
      0,
      undefined,
      undefined,
      [],
      undefined,
      item,
    );
    expect(callers).toEqual({
      calls: [
        {
          name: 'main.ts',
          kind: 'module',
          path: 'main.ts',
          line: 1,
          col: 1,
          count: 1,
          site: { path: 'main.ts', line: 3, col: 20 },
        },
      ],
    });
    const caller = "import { add } from './lib';\n\nexport function twice() {\n  return add(add(1, 2), 3);\n}\n";
    const [twice] = (
      (await tsQuery(server, 'calls.ts', caller, 'callHierarchy', caller.indexOf('twice'))) as {
        calls: TsCall[];
      }
    ).calls;
    const out = await tsQuery(
      server,
      'calls.ts',
      caller,
      'callsOutgoing',
      0,
      undefined,
      undefined,
      [],
      undefined,
      twice,
    );
    expect(out).toMatchObject({
      calls: [{ name: 'add', path: 'lib.ts', line: 2, count: 2, site: { path: 'calls.ts', line: 4, col: 10 } }],
    });
  });

  it('reports diagnostics for the unsaved text', async () => {
    expect(await tsQuery(server, 'main.ts', main, 'diagnostics')).toEqual({ diagnostics: [] });
    const broken = main.replace('add(1, 2)', "add(1, '2')");
    const r = await tsQuery(server, 'main.ts', broken, 'diagnostics');
    expect(r).toMatchObject({ diagnostics: [{ line: 3, col: 27, severity: 'error', code: 2345 }] });
  });

  it('reports diagnostics of project files that are not open', async () => {
    const r = (await tsQuery(server, 'main.ts', main, 'projectDiagnostics')) as { problems: TsProblem[] };
    expect(r.problems).toMatchObject([{ path: 'unopened.ts', line: 1, col: 14, severity: 'error', code: 2322 }]);
  });

  it('completes members and details them', async () => {
    const text = 'const s = "x";\ns.';
    const r = await tsQuery(server, 'main.ts', text, 'completions', text.length);
    const entry = 'completions' in r ? r.completions.find((c) => c.name === 'toUpperCase') : undefined;
    expect(entry).toMatchObject({ kind: 'method' });
    expect(await tsQuery(server, 'main.ts', text, 'completionDetails', text.length, entry)).toMatchObject({
      details: { text: '(method) String.toUpperCase(): string', edits: [] },
    });
  });

  it('offers an auto-import with its import edit', async () => {
    const text = 'export const two = ad';
    const r = await tsQuery(server, 'main.ts', text, 'completions', text.length);
    const entry = 'completions' in r ? r.completions.find((c) => c.name === 'add') : undefined;
    expect(entry).toMatchObject({ action: true, module: './lib' });
    expect(await tsQuery(server, 'main.ts', text, 'completionDetails', text.length, entry)).toMatchObject({
      details: { docs: 'Adds two numbers.', edits: [{ from: 0, to: 0, insert: 'import { add } from "./lib";\n\n' }] },
    });
  });

  it('renames a symbol across both files', async () => {
    const r = await tsQuery(server, 'main.ts', main, 'rename', callAt, undefined, 'plus');
    expect('rename' in r && r.rename.sort((a, b) => a.path.localeCompare(b.path))).toEqual([
      { path: 'lib.ts', edits: [{ line: 2, col: 17, endLine: 2, endCol: 20, insert: 'plus' }] },
      {
        path: 'main.ts',
        edits: [
          { line: 1, col: 10, endLine: 1, endCol: 13, insert: 'plus' },
          { line: 3, col: 20, endLine: 3, endCol: 23, insert: 'plus' },
        ],
      },
    ]);
    expect(await tsQuery(server, 'main.ts', main, 'rename', main.indexOf('1,'), undefined, 'x')).toMatchObject({
      error: expect.any(String),
    });
  });

  it('offers the missing import as a quick fix', async () => {
    const text = 'export const three = add(1, 2);\n';
    const r = await tsQuery(server, 'main.ts', text, 'codeFixes', text.indexOf('add') + 1);
    const fix = 'fixes' in r ? r.fixes.find((f) => f.description.includes('./lib')) : undefined;
    expect(fix?.files).toEqual([
      {
        path: 'main.ts',
        edits: [{ line: 1, col: 1, endLine: 1, endCol: 1, insert: 'import { add } from "./lib";\n\n' }],
      },
    ]);
    expect(await tsQuery(server, 'main.ts', text, 'codeFixes', text.indexOf('1,'))).toEqual({ fixes: [] });
  });

  it('fixes all missing imports in the file at once', async () => {
    const text = 'export const a = add(1, 2);\nexport const b = add(two, 3);\n';
    const r = await tsQuery(server, 'main.ts', text, 'codeFixes', text.indexOf('add') + 1);
    const all = 'fixes' in r ? r.fixes.find((f) => f.description.endsWith('(fix all in file)')) : undefined;
    expect(all?.fixId).toBe('fixMissingImport');
    const fixed = await tsQuery(server, 'main.ts', text, 'fixAll', 0, undefined, 'fixMissingImport');
    const edit = 'edits' in fixed ? fixed.edits[0]?.edits[0] : undefined;
    expect(edit?.insert).toContain('import { add } from "./lib";');
    expect(edit?.insert).toContain('import { two } from "./pkg/two";');
    const every = await tsQuery(server, 'main.ts', text, 'fixAll');
    expect('edits' in every ? every.edits[0]?.edits[0]?.insert : undefined).toBe(edit?.insert);
    expect(await tsQuery(server, 'main.ts', 'export const c = 1;\n', 'fixAll')).toEqual({ edits: [] });
  });

  it('extracts a selected expression to a constant and renames it', async () => {
    const text = 'export function area(r: number) {\n  return 3.14 * r * r;\n}\n';
    const pos = text.indexOf('3.14');
    const end = pos + 4;
    const list = await tsQuery(server, 'area.ts', text, 'refactors', pos, undefined, undefined, [], end);
    const pick = 'refactors' in list ? list.refactors.find((r) => r.action === 'constant_scope_1') : undefined;
    expect(pick?.description).toBe('Extract to constant in module scope');
    const r = await tsQuery(
      server,
      'area.ts',
      text,
      'refactorEdits',
      pos,
      undefined,
      undefined,
      [],
      end,
      undefined,
      pick,
    );
    if (!('refactorEdits' in r)) throw new Error(JSON.stringify(r));
    expect(r.refactorEdits.created).toEqual([]);
    expect(r.refactorEdits.files.map((f) => f.path)).toEqual(['area.ts']);
    expect(r.refactorEdits.renameAt?.path).toBe('area.ts');
  });

  it('moves a declaration to a new file', async () => {
    const text = 'export const helper = 1;\nexport const other = helper + 1;\n';
    const pos = text.indexOf('export const helper');
    const end = text.indexOf(';') + 1;
    const list = await tsQuery(server, 'mover.ts', text, 'refactors', pos, undefined, undefined, [], end);
    const pick = 'refactors' in list ? list.refactors.find((r) => r.refactor === 'Move to a new file') : undefined;
    expect(pick).toBeDefined();
    const r = await tsQuery(
      server,
      'mover.ts',
      text,
      'refactorEdits',
      pos,
      undefined,
      undefined,
      [],
      end,
      undefined,
      pick,
    );
    if (!('refactorEdits' in r)) throw new Error(JSON.stringify(r));
    expect(r.refactorEdits.created).toEqual(['helper.ts']);
    expect(r.refactorEdits.files.map((f) => f.path).sort()).toEqual(['helper.ts', 'mover.ts']);
  });

  it('adds the import a pasted call needs', async () => {
    const from = main.indexOf('add(1, 2)');
    const to = from + 'add(1, 2)'.length;
    expect(await tsQuery(server, 'main.ts', main, 'preparePasteEdits', from, undefined, undefined, [], to)).toEqual({
      prepared: true,
    });
    const target = 'export const total = 0;\n';
    writeFileSync(path.join(root, 'target.ts'), target);
    const at = target.indexOf('0');
    const paste = { text: 'add(1, 2)', from: { path: 'main.ts', line: 3, col: 20, endLine: 3, endCol: 29 } };
    const r = await tsQuery(
      server,
      'target.ts',
      target,
      'pasteEdits',
      at,
      undefined,
      undefined,
      [{ path: 'main.ts', text: main }],
      at + 1,
      undefined,
      undefined,
      paste,
    );
    if (!('pasteEdits' in r)) throw new Error(JSON.stringify(r));
    const text = [...r.pasteEdits]
      .sort((a, b) => b.from - a.from)
      .reduce((t, e) => t.slice(0, e.from) + e.insert + t.slice(e.to), target);
    expect(text).toBe("import { add } from './lib';\n\nexport const total = add(1, 2);\n");
  });

  it('organizes imports by removing an unused one', async () => {
    const text = "import { add } from './lib';\n\nexport const one = 1;\n";
    expect(await tsQuery(server, 'main.ts', text, 'organizeImports')).toEqual({
      edits: [{ path: 'main.ts', edits: [{ line: 1, col: 1, endLine: 2, endCol: 1, insert: '' }] }],
    });
  });

  it('updates the import when a file moves', async () => {
    expect(await tsQuery(server, 'lib.ts', lib, 'fileRename', 0, undefined, 'util/lib.ts')).toEqual({
      edits: [{ path: 'main.ts', edits: [{ line: 1, col: 22, endLine: 1, endCol: 27, insert: './util/lib' }] }],
    });
  });

  it('updates the import when a folder moves', async () => {
    expect(await tsQuery(server, 'pkg', '', 'fileRename', 0, undefined, 'lib/pkg')).toEqual({
      edits: [{ path: 'usesPkg.ts', edits: [{ line: 1, col: 22, endLine: 1, endCol: 31, insert: './lib/pkg/two' }] }],
    });
  });

  it('shows the signature with the active parameter inside a call', async () => {
    const text = "import { add } from './lib';\n\nexport const sum = add(1, ";
    const r = await tsQuery(server, 'main.ts', text, 'signatureHelp', text.length);
    expect(r).toEqual({
      signature: { text: 'add(a: number, b: number): number', from: 15, to: 24, param: '', docs: 'Adds two numbers.' },
    });
    expect(await tsQuery(server, 'main.ts', main, 'signatureHelp', main.length - 1)).toEqual({ signature: null });
  });

  it('uses the unsaved text of the other file, and its disk text once dropped', async () => {
    const edited = `// moved\n\n${lib}`;
    const others = [{ path: 'lib.ts', text: edited }];
    expect(await tsQuery(server, 'main.ts', main, 'definition', callAt, undefined, undefined, others)).toEqual({
      spans: [{ path: 'lib.ts', line: 4, col: 17, endLine: 4, endCol: 20 }],
    });
    const r = await tsQuery(server, 'main.ts', main, 'rename', callAt, undefined, 'plus', others);
    expect('rename' in r && r.rename.find((f) => f.path === 'lib.ts')).toEqual({
      path: 'lib.ts',
      edits: [{ line: 4, col: 17, endLine: 4, endCol: 20, insert: 'plus' }],
    });
    expect(await tsQuery(server, 'main.ts', main, 'definition', callAt)).toEqual({
      spans: [{ path: 'lib.ts', line: 2, col: 17, endLine: 2, endCol: 20 }],
    });
  });

  it('lists the symbols of a file and finds symbols across the project', async () => {
    const text = 'export class Box {\n  size = 1;\n  grow() {}\n}\n';
    expect(await tsQuery(server, 'box.ts', text, 'navtree')).toEqual({
      symbols: [
        { name: 'Box', kind: 'class', line: 1, col: 14, depth: 0, endLine: 4, endCol: 2, modifiers: 'export' },
        { name: 'size', kind: 'property', line: 2, col: 3, depth: 1, endLine: 2, endCol: 12 },
        { name: 'grow', kind: 'method', line: 3, col: 3, depth: 1, endLine: 3, endCol: 12 },
      ],
    });
    expect(await tsQuery(server, 'main.ts', main, 'navto', 0, undefined, 'add')).toEqual({
      symbols: [{ name: 'add', kind: 'function', line: 2, col: 1, depth: 0, path: 'lib.ts' }],
    });
  });

  it('gives parameter name and type hints in the asked range', async () => {
    const line = main.indexOf('export const');
    expect(await tsQuery(server, 'main.ts', main, 'inlayHints', line, undefined, undefined, [], main.length)).toEqual({
      hints: [
        { pos: main.indexOf(' = add'), text: ': number', kind: 'type', before: true },
        { pos: main.indexOf('1,'), text: 'a:', kind: 'parameter', after: true },
        { pos: main.indexOf('2)'), text: 'b:', kind: 'parameter', after: true },
      ],
    });
    expect(await tsQuery(server, 'main.ts', main, 'inlayHints', 0, undefined, undefined, [], line)).toEqual({
      hints: [],
    });
  });

  it('gives semantic tokens as offset, length, type and modifiers', async () => {
    const r = await tsQuery(server, 'main.ts', main, 'semanticTokens', 0, undefined, undefined, [], main.length);
    if (!('semantic' in r)) throw new Error('no tokens');
    const { types, modifiers, data } = r.semantic;
    const tokens = [];
    for (let i = 0; i < data.length; i += 4)
      tokens.push({
        text: main.slice(data[i], data[i] + data[i + 1]),
        type: types[data[i + 2]],
        mods: modifiers.filter((_, b) => data[i + 3] & (1 << b)),
      });
    expect(tokens).toContainEqual({ text: 'sum', type: 'variable', mods: ['declaration', 'readonly'] });
    expect(tokens).toContainEqual({ text: 'add', type: 'function', mods: [] });
  });

  it('reads inlay hint preferences from the project settings', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'av-inlay-'));
    mkdirSync(path.join(dir, '.vscode'));
    writeFileSync(
      path.join(dir, '.vscode/settings.json'),
      '{\n  // hints\n  "typescript.inlayHints.parameterNames.enabled": "all",\n  "typescript.inlayHints.variableTypes.enabled": false,\n}\n',
    );
    const p = inlayPreferences(dir);
    rmSync(dir, { recursive: true, force: true });
    expect([p.includeInlayParameterNameHints, p.includeInlayVariableTypeHints]).toEqual(['all', false]);
    expect(inlayPreferences(dir).includeInlayParameterNameHints).toBe('literals');
  });

  it('refuses other files and paths outside the project', async () => {
    expect(await tsQuery(server, 'notes.md', '', 'diagnostics')).toEqual({
      error: 'not a TypeScript or JavaScript file',
    });
    await expect(tsQuery(server, '../x.ts', '', 'diagnostics')).rejects.toThrow('outside');
  });
});

describe('TsServer', () => {
  it('restarts the root server and answers from a fresh one', async () => {
    expect(restart(root)).toEqual({ restarted: false });
    const first = serverFor(root);
    expect(await tsRequest(root, 'main.ts', main, 'definition', main.indexOf('add(1'))).toHaveProperty('spans');
    expect(await tsRequest(root, 'main.ts', main, 'restart')).toEqual({ restarted: true });
    await first.exited;
    const second = serverFor(root);
    expect(second).not.toBe(first);
    const r = await tsRequest(root, 'main.ts', main, 'definition', main.indexOf('add(1'));
    expect('spans' in r && r.spans[0].path).toBe('lib.ts');
    second.stop();
  }, 30_000);

  it('stops after the idle time', async () => {
    let exited = false;
    const s = new TsServer(root, 50, () => {
      exited = true;
    });
    expect(s.running).toBe(true);
    await s.exited;
    expect(exited && !s.running).toBe(true);
  }, 10_000);
});

describe('ServerPool', () => {
  const fake = (name: string, stopped: string[]) => (onExit: () => void) => {
    const s = {
      running: true,
      stop: () => {
        s.running = false;
        stopped.push(name);
        onExit();
      },
    };
    return s;
  };

  it('stops the least recently used server past the cap and restarts it on its next request', () => {
    const stopped: string[] = [];
    const pool = new ServerPool<{ running: boolean; stop(): void }>(3);
    const a = pool.get('a', fake('a', stopped));
    pool.get('b', fake('b', stopped));
    pool.get('c', fake('c', stopped));
    expect(pool.get('a', fake('a2', stopped))).toBe(a);
    pool.get('d', fake('d', stopped));
    expect(stopped).toEqual(['b']);
    expect(pool.keys()).toEqual(['c', 'a', 'd']);
    const b = pool.get('b', fake('b2', stopped));
    expect(b?.running).toBe(true);
    expect(stopped).toEqual(['b', 'c']);
    expect(pool.keys()).toEqual(['a', 'd', 'b']);
  });

  it('forgets a server that exits on its own and skips keys with no server', () => {
    const stopped: string[] = [];
    const pool = new ServerPool<{ running: boolean; stop(): void }>(3);
    pool.get('a', fake('a', stopped))?.stop();
    expect(pool.keys()).toEqual([]);
    expect(pool.get('none', () => null)).toBeNull();
    expect(pool.stop('none')).toBe(false);
  });
});

describe('tsserverRuntime', () => {
  it('runs tsserver on node when found, else on Bun', () => {
    expect(tsserverRuntime((name) => (name === 'node' ? '/usr/bin/node' : null))).toBe('/usr/bin/node');
    expect(tsserverRuntime(() => null)).toBe(process.execPath);
  });
});
