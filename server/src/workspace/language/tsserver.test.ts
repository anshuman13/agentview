import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'bun:test';
import { ServerPool, TsServer, tsQuery } from './tsserver.js';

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

  it('refuses other files and paths outside the project', async () => {
    expect(await tsQuery(server, 'notes.md', '', 'diagnostics')).toEqual({
      error: 'not a TypeScript or JavaScript file',
    });
    await expect(tsQuery(server, '../x.ts', '', 'diagnostics')).rejects.toThrow('outside');
  });
});

describe('TsServer', () => {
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
});
