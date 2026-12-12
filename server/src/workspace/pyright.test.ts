import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'bun:test';
import { PyServer, langserverPath, projectFolder, pyQuery } from './pyright.js';

const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'av-py-')));
const bin = path.join(root, '.venv/bin/pyright-langserver');
const main = 'from lib import greet\n\nprint(greet("x"))\nmissing\n';
mkdirSync(path.dirname(bin), { recursive: true });
writeFileSync(path.join(root, 'pyproject.toml'), '');
writeFileSync(path.join(root, 'lib.py'), 'def greet(name):\n    return name\n');
mkdirSync(path.join(root, 'sub/pkg'), { recursive: true });
writeFileSync(path.join(root, 'sub/setup.py'), '');

// A canned LSP server: framed JSON over stdio, diagnostics for every word "missing" in the latest text.
writeFileSync(
  bin,
  `#!${process.execPath}
const lib = ${JSON.stringify(`file://${root}/lib.py`)};
const at = (line, character) => ({ line, character });
const range = (l, c, e) => ({ start: at(l, c), end: at(l, e) });
const send = (m) => {
  const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...m }));
  process.stdout.write('Content-Length: ' + body.length + '\\r\\n\\r\\n');
  process.stdout.write(body);
};
const publish = (uri, version, text) => {
  const diagnostics = text.split('\\n').flatMap((l, n) => l === 'missing'
    ? [{ range: range(n, 0, 7), severity: 1, code: 'reportUndefinedVariable', message: '"missing" is not defined' }]
    : []);
  diagnostics.push({ range: range(0, 0, 4), severity: 4, message: 'hint' });
  send({ method: 'textDocument/publishDiagnostics', params: { uri, version, diagnostics } });
};
const handle = (m) => {
  const p = m.params;
  if (m.method === 'initialize') send({ id: m.id, result: { capabilities: {} } });
  else if (m.method === 'initialized') send({ id: 99, method: 'workspace/configuration', params: { items: [{ section: 'python' }] } });
  else if (m.method === 'textDocument/didOpen') publish(p.textDocument.uri, p.textDocument.version, p.textDocument.text);
  else if (m.method === 'textDocument/didChange') publish(p.textDocument.uri, p.textDocument.version, p.contentChanges[0].text);
  else if (m.method === 'textDocument/hover')
    send({ id: m.id, result: { contents: { kind: 'markdown', value: '\`\`\`python\\n(function) def greet(name) -> str\\n\`\`\`\\n---\\nSays hello.' } } });
  else if (m.method === 'textDocument/definition')
    send({ id: m.id, result: [{ targetUri: lib, targetRange: range(0, 0, 9), targetSelectionRange: range(0, 4, 9) }] });
  else if (m.method === 'textDocument/references')
    send({ id: m.id, result: [{ uri: lib, range: range(0, 4, 9) }, { uri: p.textDocument.uri, range: range(2, 6, 11) }, { uri: 'file:///elsewhere/x.py', range: range(0, 0, 1) }] });
  else if (m.method === 'textDocument/rename')
    send({ id: m.id, result: { changes: { [lib]: [{ range: range(0, 4, 9), newText: p.newName }] } } });
  else if (m.id !== undefined) send({ id: m.id, result: null });
};
let buf = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  for (;;) {
    const head = buf.indexOf('\\r\\n\\r\\n');
    if (head < 0) return;
    const length = Number(/Content-Length: (\\d+)/.exec(buf.subarray(0, head).toString())[1]);
    if (buf.length < head + 4 + length) return;
    const body = buf.subarray(head + 4, head + 4 + length).toString();
    buf = buf.subarray(head + 4 + length);
    handle(JSON.parse(body));
  }
});
`,
);
chmodSync(bin, 0o755);

const server = new PyServer(root, root, bin);
afterAll(() => {
  server.stop();
  rmSync(root, { recursive: true, force: true });
});

describe('pyright', () => {
  it('finds the project folder and the venv language server', () => {
    expect(projectFolder(root, path.join(root, 'sub/pkg/a.py'))).toBe(path.join(root, 'sub'));
    expect(projectFolder(root, path.join(root, 'main.py'))).toBe(root);
    expect(langserverPath(path.join(root, 'sub'), root)).toBe(bin);
  });

  it('answers hover with the signature and docs', async () => {
    expect(await pyQuery(server, 'main.py', main, 'quickinfo', main.indexOf('greet('))).toEqual({
      info: { kind: '', text: '(function) def greet(name) -> str', docs: 'Says hello.' },
    });
  });

  it('finds the definition and references inside the project', async () => {
    expect(await pyQuery(server, 'main.py', main, 'definition', 30)).toEqual({
      spans: [{ path: 'lib.py', line: 1, col: 5, endLine: 1, endCol: 10 }],
    });
    expect(await pyQuery(server, 'main.py', main, 'references', 30)).toEqual({
      spans: [
        { path: 'lib.py', line: 1, col: 5, endLine: 1, endCol: 10, text: 'def greet(name):' },
        { path: 'main.py', line: 3, col: 7, endLine: 3, endCol: 12, text: 'print(greet("x"))' },
      ],
    });
  });

  it('renames through a workspace edit', async () => {
    expect(await pyQuery(server, 'main.py', main, 'rename', 30, 'hello')).toEqual({
      rename: [{ path: 'lib.py', edits: [{ line: 1, col: 5, endLine: 1, endCol: 10, insert: 'hello' }] }],
    });
  });

  it('returns the diagnostics published for the latest text, hints left out', async () => {
    expect(await pyQuery(server, 'main.py', main, 'diagnostics')).toEqual({
      diagnostics: [
        {
          line: 4,
          col: 1,
          endLine: 4,
          endCol: 8,
          message: '"missing" is not defined',
          code: 0,
          rule: 'reportUndefinedVariable',
          severity: 'error',
        },
      ],
    });
    expect(await pyQuery(server, 'main.py', 'print(1)\n', 'diagnostics')).toEqual({ diagnostics: [] });
  });

  it('stays quiet without a language server', async () => {
    expect(await pyQuery(null, 'main.py', main, 'quickinfo')).toEqual({ info: null });
    expect(await pyQuery(null, 'main.py', main, 'diagnostics')).toEqual({ diagnostics: [] });
  });

  it('stops when idle', async () => {
    const idle = new PyServer(root, root, bin, 50);
    expect(await idle.exited).not.toBeNull();
    expect(idle.running).toBe(false);
  });
});
