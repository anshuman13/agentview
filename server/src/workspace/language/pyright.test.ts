import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'bun:test';
import {
  PyServer,
  diagnosticModeOf,
  langserverPath,
  projectFolder,
  pyProjectDiagnostics,
  pyQuery,
  pyRequest,
  ruffImports,
} from './pyright.js';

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
  if (m.method === 'initialize')
    send({ id: m.id, result: { capabilities: { inlayHintProvider: true, executeCommandProvider: { commands: ['pyright.organizeimports'] } } } });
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
  else if (m.method === 'textDocument/completion')
    send({ id: m.id, result: { isIncomplete: false, items: [
      { label: 'greet', kind: 3, sortText: '09.0001.greet' },
      { label: 'Path', kind: 7, sortText: '12.0001.Path', labelDetails: { description: 'pathlib' },
        additionalTextEdits: [{ range: range(0, 0, 0), newText: 'from pathlib import Path\\n' }] },
    ] } });
  else if (m.method === 'completionItem/resolve' && p.label === 'greet')
    send({ id: m.id, result: { ...p, documentation: { kind: 'markdown', value: '\`\`\`python\\ndef greet(name) -> str\\n\`\`\`' } } });
  else if (m.method === 'completionItem/resolve')
    send({ id: m.id, result: { ...p, documentation: { kind: 'markdown', value: '\`\`\`python\\nclass Path()\\n\`\`\`\\n---\\nA path.' } } });
  else if (m.method === 'textDocument/signatureHelp')
    send({ id: m.id, result: { signatures: [{ label: '(name) -> str', documentation: 'Says hello.',
      parameters: [{ label: [1, 5], documentation: { kind: 'markdown', value: 'Who.' } }] }], activeSignature: 0, activeParameter: 0 } });
  else if (m.method === 'textDocument/documentSymbol')
    send({ id: m.id, result: [{ name: 'Greeter', kind: 5, range: range(4, 0, 9), selectionRange: range(4, 6, 13),
      children: [{ name: 'hi', kind: 6, range: range(5, 4, 12), selectionRange: range(5, 8, 10) }] },
      { name: 'x', kind: 13, range: range(0, 0, 5), selectionRange: range(0, 0, 1) }] });
  else if (m.method === 'workspace/symbol')
    send({ id: m.id, result: [{ name: 'greet', kind: 12, location: { uri: lib, range: range(0, 4, 9) } },
      { name: 'greet', kind: 12, location: { uri: 'file://' + ${JSON.stringify(root)} + '/.venv/lib/x.py', range: range(0, 0, 1) } }] });
  else if (m.method === 'textDocument/prepareCallHierarchy')
    send({ id: m.id, result: [{ name: 'greet', kind: 12, uri: lib, range: range(0, 0, 9), selectionRange: range(0, 4, 9) }] });
  else if (m.method === 'callHierarchy/incomingCalls')
    send({ id: m.id, result: [{ from: { name: 'main', kind: 12, uri: lib.replace('lib.py', 'main.py'), range: range(2, 0, 9), selectionRange: range(2, 0, 5) },
      fromRanges: [range(2, 6, 11), range(3, 6, 11)] },
      { from: { name: 'x', kind: 12, uri: 'file:///elsewhere/x.py', range: range(0, 0, 1), selectionRange: range(0, 0, 1) }, fromRanges: [range(0, 0, 1)] }] });
  else if (m.method === 'callHierarchy/outgoingCalls')
    send({ id: m.id, result: [{ to: { name: 'print', kind: 12, uri: 'file:///typeshed/builtins.pyi', range: range(0, 0, 1), selectionRange: range(0, 0, 1) }, fromRanges: [range(1, 4, 9)] }] });
  else if (m.method === 'textDocument/inlayHint')
    send({ id: m.id, result: [{ label: ': int', position: at(2, 5), kind: 1 }, { label: [{ value: 'name' }, { value: '=' }], position: at(2, 12), kind: 2, paddingRight: true }] });
  else if (m.method === 'textDocument/codeAction')
    send({ id: m.id, result: p.context.diagnostics[0].code !== 'reportUndefinedVariable' ? [] : [
      { title: 'from lib import missing', kind: 'quickfix', edit: { changes: { [p.textDocument.uri]: [{ range: range(0, 0, 0), newText: 'from lib import missing\\n' }] } } },
      { title: 'Organize', command: 'x.organize', arguments: [p.textDocument.uri] },
      { title: 'Nothing', kind: 'quickfix' },
    ] });
  else if (m.method === 'workspace/executeCommand') {
    send({ id: 'edit', method: 'workspace/applyEdit', params: { edit: { changes: { [p.arguments[0]]: [{ range: range(0, 0, 0), newText: 'import os\\n' }] } } } });
    send({ id: m.id, result: null });
  }
  else if (m.id !== undefined && m.method) send({ id: m.id, result: null });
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
// A stand-in ruff whose import sorting sorts the leading import lines.
const ruff = path.join(root, '.venv/bin/ruff');
writeFileSync(
  ruff,
  `#!${process.execPath}
const text = require('fs').readFileSync(0, 'utf8').split('\\n');
const n = text.findIndex((l) => !l.startsWith('import '));
process.stdout.write([...text.slice(0, n).sort(), ...text.slice(n)].join('\\n'));
`,
);
chmodSync(ruff, 0o755);

const server = new PyServer(root, root, bin);
afterAll(() => {
  server.stop();
  rmSync(root, { recursive: true, force: true });
});

describe('pyright', () => {
  it('uses workspace mode only up to the file limit', () => {
    expect(diagnosticModeOf(root, 2)).toBe('workspace');
    writeFileSync(path.join(root, 'sub/pkg/a.py'), '');
    expect(diagnosticModeOf(root, 2)).toBe('openFilesOnly');
    rmSync(path.join(root, 'sub/pkg/a.py'));
  });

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

  it('maps completions and resolves an auto-import', async () => {
    const r = await pyQuery(server, 'main.py', main, 'completions', 10);
    if (!('completions' in r)) throw new Error('no completions');
    expect(r.completions.map(({ data, ...c }) => c)).toEqual([
      { name: 'greet', kind: 'function', sort: '09.0001.greet' },
      { name: 'Path', kind: 'class', sort: '12.0001.Path', module: 'pathlib', action: true },
    ]);
    const path = r.completions[1];
    expect(
      await pyQuery(server, 'main.py', main, 'completionDetails', 10, undefined, [], {
        name: path.name,
        data: path.data,
      }),
    ).toEqual({
      details: {
        text: 'class Path()',
        docs: 'A path.',
        edits: [{ from: 0, to: 0, insert: 'from pathlib import Path\n' }],
      },
    });
    const greet = r.completions[0];
    expect(
      await pyQuery(server, 'main.py', main, 'completionDetails', 10, undefined, [], {
        name: greet.name,
        data: greet.data,
      }),
    ).toEqual({ details: { text: 'def greet(name) -> str', docs: '', edits: [] } });
  });

  it('maps signature help with the active parameter', async () => {
    expect(await pyQuery(server, 'main.py', main, 'signatureHelp', 30)).toEqual({
      signature: { text: '(name) -> str', from: 1, to: 5, param: 'Who.', docs: 'Says hello.' },
    });
  });

  it('lists document symbols nested and workspace symbols in the project', async () => {
    expect(await pyQuery(server, 'main.py', main, 'navtree')).toEqual({
      symbols: [
        { name: 'x', kind: 'var', line: 1, col: 1, depth: 0, endLine: 1, endCol: 6 },
        { name: 'Greeter', kind: 'class', line: 5, col: 7, depth: 0, endLine: 5, endCol: 10 },
        { name: 'hi', kind: 'method', line: 6, col: 9, depth: 1, endLine: 6, endCol: 13 },
      ],
    });
    expect(await pyQuery(server, 'main.py', main, 'navto', 0, 'gre')).toEqual({
      symbols: [{ name: 'greet', kind: 'function', line: 1, col: 5, depth: 0, path: 'lib.py' }],
    });
  });

  it('answers the call hierarchy for the position or a call hierarchy entry', async () => {
    const root = { name: 'greet', kind: 'function', path: 'lib.py', line: 1, col: 5, count: 0 };
    expect(await pyQuery(server, 'main.py', main, 'callHierarchy', 30)).toEqual({
      calls: [{ ...root, site: { path: 'lib.py', line: 1, col: 5 } }],
    });
    const item = { path: 'lib.py', line: 1, col: 5 };
    expect(
      await pyQuery(server, 'main.py', main, 'callsIncoming', 0, undefined, [], undefined, undefined, item),
    ).toEqual({
      calls: [
        {
          name: 'main',
          kind: 'function',
          path: 'main.py',
          line: 3,
          col: 1,
          count: 2,
          site: { path: 'main.py', line: 3, col: 7 },
        },
      ],
    });
    expect(
      await pyQuery(server, 'main.py', main, 'callsOutgoing', 0, undefined, [], undefined, undefined, item),
    ).toEqual({
      calls: [],
    });
  });

  it('maps inlay hints when the server has them', async () => {
    expect(await pyQuery(server, 'main.py', main, 'inlayHints', 0, undefined, [], undefined, main.length)).toEqual({
      hints: [
        { pos: main.indexOf('print') + 5, text: ': int', kind: 'type' },
        { pos: main.indexOf('print') + 12, text: 'name=', kind: 'parameter', after: true },
      ],
    });
  });

  it('lists the server quick fixes for the diagnostic at the caret', async () => {
    expect(await pyQuery(server, 'main.py', main, 'codeFixes', main.indexOf('missing') + 2)).toEqual({
      fixes: [
        {
          description: 'from lib import missing',
          files: [
            {
              path: 'main.py',
              edits: [{ line: 1, col: 1, endLine: 1, endCol: 1, insert: 'from lib import missing\n' }],
            },
          ],
        },
        {
          description: 'Organize',
          files: [{ path: 'main.py', edits: [{ line: 1, col: 1, endLine: 1, endCol: 1, insert: 'import os\n' }] }],
        },
      ],
    });
    expect(await pyQuery(server, 'main.py', main, 'codeFixes', 0)).toEqual({ fixes: [] });
  });

  it('organizes imports with ruff, else the server command', async () => {
    const text = 'import sys\nimport os\n\nprint(os, sys)\n';
    expect(await ruffImports(root, 'main.py', text)).toEqual({
      edits: [{ path: 'main.py', edits: [{ line: 1, col: 8, endLine: 2, endCol: 9, insert: 'os\nimport sy' }] }],
    });
    expect(await pyQuery(server, 'main.py', text, 'organizeImports')).toEqual({
      edits: [{ path: 'main.py', edits: [{ line: 1, col: 1, endLine: 1, endCol: 1, insert: 'import os\n' }] }],
    });
    expect(await pyQuery(null, 'main.py', text, 'organizeImports')).toEqual({
      error: 'Organize Imports for Python needs ruff',
    });
  });

  it('lists the project problems from pyright --outputjson', async () => {
    const cli = path.join(root, '.venv/bin/pyright');
    const range = { start: { line: 3, character: 0 }, end: { line: 3, character: 7 } };
    const reply = {
      generalDiagnostics: [
        {
          file: path.join(root, 'lib.py'),
          severity: 'error',
          message: '"missing" is not defined',
          range,
          rule: 'reportUndefinedVariable',
        },
        { file: path.join(root, 'main.py'), severity: 'warning', message: 'Import cycle' },
        { file: '/elsewhere/x.py', severity: 'error', message: 'outside', range },
      ],
    };
    writeFileSync(
      cli,
      `#!${process.execPath}\nif (process.cwd().endsWith('sub')) await Bun.sleep(5000);\nconsole.log(${JSON.stringify(JSON.stringify(reply))});\n`,
    );
    chmodSync(cli, 0o755);
    expect(await pyProjectDiagnostics(root, 'main.py')).toEqual({
      problems: [
        {
          path: 'lib.py',
          ...{ line: 4, col: 1, endLine: 4, endCol: 8 },
          message: '"missing" is not defined',
          code: 0,
          rule: 'reportUndefinedVariable',
          severity: 'error',
        },
        {
          path: 'main.py',
          line: 1,
          col: 1,
          endLine: 1,
          endCol: 1,
          message: 'Import cycle',
          code: 0,
          severity: 'warning',
        },
      ],
    });
    writeFileSync(path.join(root, 'sub/pkg/a.py'), '');
    expect(await pyProjectDiagnostics(root, 'sub/pkg/a.py', 200)).toEqual({ problems: [], more: 2 });
  });

  it('stays quiet without a language server', async () => {
    expect(await pyQuery(null, 'main.py', main, 'signatureHelp')).toEqual({ signature: null });
    expect('error' in (await pyQuery(null, 'main.py', main, 'completions'))).toBe(true);
    expect(await pyQuery(null, 'main.py', main, 'quickinfo')).toEqual({ info: null });
    expect(await pyQuery(null, 'main.py', main, 'diagnostics')).toEqual({ diagnostics: [] });
  });

  it('restarts the project server', async () => {
    expect(await pyRequest(root, 'main.py', main, 'restart')).toEqual({ restarted: false });
    expect(await pyRequest(root, 'main.py', main, 'quickinfo', main.indexOf('greet('))).toHaveProperty('info');
    expect(await pyRequest(root, 'main.py', main, 'restart')).toEqual({ restarted: true });
    expect(await pyRequest(root, 'main.py', main, 'restart')).toEqual({ restarted: false });
  });

  it('stops when idle', async () => {
    const idle = new PyServer(root, root, bin, 50);
    expect(await idle.exited).not.toBeNull();
    expect(idle.running).toBe(false);
  });
});
