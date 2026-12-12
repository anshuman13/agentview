import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import type { Subprocess } from 'bun';
import type { TsBuffer } from './tsserver.js';
import type {
  TsCall,
  TsCallLoc,
  TsCompletion,
  TsCompletionEntry,
  TsDiagnostic,
  TsFileEdits,
  TsInlayHint,
  TsOp,
  TsProblem,
  TsFix,
  TsReply,
  TsSpan,
  TsSymbol,
} from '../../../../shared/protocol.js';
import { errText, inside } from '../../../../shared/util.js';
import { projectRuff, runFormatter } from './format.js';
import { safeResolve } from '../paths.js';
import { ServerPool } from './tsserver.js';

type Pos = { line: number; character: number };
type Range = { start: Pos; end: Pos };
type Location = { uri: string; range: Range };
type LocationLink = { targetUri: string; targetSelectionRange: Range };
type TextEdit = { range: Range; newText: string };
type WorkspaceEdit = {
  changes?: Record<string, TextEdit[]>;
  documentChanges?: { textDocument?: { uri: string }; edits?: TextEdit[] }[];
};
type LspDiagnostic = { range: Range; message: string; severity?: number; code?: string | number };
type Capabilities = {
  inlayHintProvider?: unknown;
  semanticTokensProvider?: { legend: { tokenTypes: string[]; tokenModifiers: string[] }; range?: unknown };
  executeCommandProvider?: { commands?: string[] };
};
type Pending = { resolve: (v: unknown) => void; reject: (err: Error) => void; timer: Timer };
type Message = {
  id?: number | string;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { message: string };
};

// The token types and modifiers the client asks for: LSP's standard lists.
const LSP_TOKEN_TYPES =
  'namespace type class enum interface struct typeParameter parameter variable property enumMember event function method macro keyword modifier comment string number regexp operator decorator'.split(
    ' ',
  );
const LSP_TOKEN_MODIFIERS =
  'declaration definition readonly static deprecated abstract async modification documentation defaultLibrary'.split(
    ' ',
  );

const IDLE_MS = 10 * 60_000;
const REQUEST_MS = 30_000;
const DIAGNOSTICS_MS = 15_000;
const PROJECT_MS = 60_000;
export const PY_FILE = /\.pyi?$/;
const BINARIES = ['pyright-langserver', 'basedpyright-langserver'];
const PROJECT_FILES = ['pyrightconfig.json', 'pyproject.toml', 'setup.py', 'setup.cfg'];

// The folder a Python file's language server runs in: the nearest one with a project file, else the repo root.
export function projectFolder(root: string, file: string) {
  for (let dir = path.dirname(file); inside(dir, root); dir = path.dirname(dir)) {
    if (PROJECT_FILES.some((f) => existsSync(path.join(dir, f)))) return dir;
    if (dir === root) break;
  }
  return root;
}

// The project's pyright or basedpyright language server: .venv/bin, then node_modules/.bin (in the project folder,
// then the repo root), then PATH; null when there is none.
export function langserverPath(folder: string, root: string) {
  const dirs = [...new Set([folder, root])].flatMap((d) => [
    path.join(d, '.venv/bin'),
    path.join(d, 'node_modules/.bin'),
  ]);
  for (const name of BINARIES) for (const d of dirs) if (existsSync(path.join(d, name))) return path.join(d, name);
  for (const name of BINARIES) {
    const found = Bun.which(name);
    if (found) return found;
  }
  return null;
}

const parsed = (body: string): Message | null => {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
};

const uriOf = (file: string) => pathToFileURL(file).href;
const fileOf = (uri: string) => (uri.startsWith('file:') ? fileURLToPath(uri) : uri);

const posAt = (text: string, offset: number): Pos => {
  const before = text.slice(0, offset).split('\n');
  return { line: before.length - 1, character: before[before.length - 1].length };
};

const offsetAt = (text: string, p: Pos) => {
  let at = 0;
  for (let n = 0; n < p.line; n++) at = text.indexOf('\n', at) + 1;
  return at + p.character;
};

const spanOf = (r: Range) => ({
  line: r.start.line + 1,
  col: r.start.character + 1,
  endLine: r.end.line + 1,
  endCol: r.end.character + 1,
});

const pyFiles = (folder: string) => new Bun.Glob('**/*.{py,pyi}').scanSync({ cwd: folder });
const notModule = (f: string) => !/(^|\/)node_modules\//.test(f);
const pyFileCount = (folder: string) => [...pyFiles(folder)].filter(notModule).length;

// Pyright offers auto-imports only from files it has analysed, so in its default openFilesOnly mode none come from
// unopened project files; workspace mode analyses them all (basedpyright offers them either way). It holds about
// 1 MB per file (Django's 909 files 950 MB, its 2,943 files 2.6 GB), so folders over the limit stay openFilesOnly.
export const WORKSPACE_FILE_LIMIT = 500;
export function diagnosticModeOf(folder: string, limit = WORKSPACE_FILE_LIMIT) {
  let n = 0;
  for (const f of pyFiles(folder)) if (notModule(f) && ++n > limit) return 'openFilesOnly';
  return 'workspace';
}

const settingsOf = (analysis: object, section?: string) =>
  section === 'python.analysis' ? analysis : section === 'python' ? { analysis } : {};

// One language server for a Python project folder, speaking LSP over stdio; it stops when idle.
export class PyServer {
  private proc: Subprocess<'pipe', 'pipe', 'ignore'>;
  private seq = 0;
  private pending = new Map<number, Pending>();
  private versions = new Map<string, number>();
  private texts = new Map<string, string>();
  private published = new Map<string, { version?: number; diagnostics: LspDiagnostic[] }>();
  private waiters = new Set<() => void>();
  private idle: Timer | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private ready: Promise<unknown>;
  private applied: WorkspaceEdit[] = [];
  private analysis: { diagnosticMode: string };
  capabilities: Promise<Capabilities>;
  exited: Promise<number>;

  constructor(
    readonly root: string,
    readonly folder: string,
    bin: string,
    private idleMs = IDLE_MS,
    onExit?: () => void,
  ) {
    this.analysis = { diagnosticMode: diagnosticModeOf(folder) };
    this.proc = Bun.spawn([bin, '--stdio'], { cwd: folder, stdin: 'pipe', stdout: 'pipe', stderr: 'ignore' });
    this.exited = this.proc.exited.then((code) => {
      clearTimeout(this.idle);
      for (const p of this.pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error('Python language server stopped'));
      }
      this.pending.clear();
      for (const w of this.waiters) w();
      onExit?.();
      return code;
    });
    void this.read();
    const folderUri = uriOf(folder);
    this.ready = this.request('initialize', {
      processId: process.pid,
      rootUri: folderUri,
      workspaceFolders: [{ uri: folderUri, name: path.basename(folder) }],
      capabilities: {
        workspace: { configuration: true, workspaceFolders: true },
        textDocument: {
          hover: { contentFormat: ['markdown', 'plaintext'] },
          publishDiagnostics: { versionSupport: true },
          definition: { linkSupport: true },
          typeDefinition: { linkSupport: true },
          rename: {},
          references: {},
          documentHighlight: {},
          completion: {
            completionItem: {
              documentationFormat: ['markdown', 'plaintext'],
              labelDetailsSupport: true,
              resolveSupport: { properties: ['documentation', 'detail', 'additionalTextEdits'] },
            },
          },
          signatureHelp: {
            signatureInformation: {
              documentationFormat: ['markdown', 'plaintext'],
              parameterInformation: { labelOffsetSupport: true },
              activeParameterSupport: true,
            },
          },
          documentSymbol: { hierarchicalDocumentSymbolSupport: true },
          callHierarchy: {},
          inlayHint: {},
          semanticTokens: {
            requests: { range: true },
            tokenTypes: LSP_TOKEN_TYPES,
            tokenModifiers: LSP_TOKEN_MODIFIERS,
            formats: ['relative'],
          },
        },
      },
    });
    this.capabilities = this.ready.then(
      (r) => (r as { capabilities?: Capabilities } | null)?.capabilities ?? {},
      () => ({}),
    );
    this.ready = this.ready.then(() => this.notify('initialized', {}));
    this.ready.catch(() => undefined);
  }

  get running() {
    return this.proc.exitCode === null && !this.proc.killed;
  }

  stop() {
    this.proc.kill();
  }

  private touch() {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.stop(), this.idleMs);
  }

  private send(msg: object) {
    const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...msg }));
    this.proc.stdin.write(`Content-Length: ${body.length}\r\n\r\n`);
    this.proc.stdin.write(body);
    this.proc.stdin.flush();
  }

  // Each message is a Content-Length header block, then that many bytes of JSON.
  private async read() {
    let buf = Buffer.alloc(0);
    for await (const chunk of this.proc.stdout) {
      buf = Buffer.concat([buf, chunk]);
      for (;;) {
        const head = buf.indexOf('\r\n\r\n');
        if (head < 0) break;
        const length = Number(/Content-Length:\s*(\d+)/i.exec(buf.subarray(0, head).toString())?.[1] ?? -1);
        if (length < 0 || buf.length < head + 4 + length) break;
        const body = buf.subarray(head + 4, head + 4 + length).toString();
        buf = buf.subarray(head + 4 + length);
        const msg = parsed(body);
        if (msg) this.receive(msg);
      }
    }
  }

  private receive(msg: Message) {
    if (msg.method && msg.id !== undefined) return this.answer(msg);
    if (msg.method === 'textDocument/publishDiagnostics') {
      const p = msg.params as { uri: string; version?: number; diagnostics: LspDiagnostic[] };
      // Workspace mode publishes for every project file; only the open ones are kept.
      if (!this.texts.has(fileOf(p.uri))) return;
      this.published.set(fileOf(p.uri), { version: p.version, diagnostics: p.diagnostics });
      for (const w of this.waiters) w();
      return;
    }
    const p = typeof msg.id === 'number' ? this.pending.get(msg.id) : undefined;
    if (!p) return;
    this.pending.delete(msg.id as number);
    clearTimeout(p.timer);
    if (msg.error) p.reject(new Error(msg.error.message));
    else p.resolve(msg.result);
  }

  // The server's own requests: settings for each configuration section, edits it asks to apply kept for
  // takeApplied, null for the rest.
  private answer(msg: Message) {
    if (msg.method === 'workspace/applyEdit') {
      const edit = (msg.params as { edit?: WorkspaceEdit } | undefined)?.edit;
      if (edit) this.applied.push(edit);
      return this.send({ id: msg.id, result: { applied: true } });
    }
    const items = (msg.params as { items?: { section?: string }[] } | undefined)?.items;
    this.send({
      id: msg.id,
      result:
        msg.method === 'workspace/configuration'
          ? (items ?? []).map((i) => settingsOf(this.analysis, i.section))
          : null,
    });
  }

  takeApplied() {
    return this.applied.splice(0);
  }

  notify(method: string, params: object) {
    this.send({ method, params });
  }

  request<T>(method: string, params: object): Promise<T> {
    this.touch();
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`The Python language server gave no ${method} reply in ${REQUEST_MS / 1000} seconds`));
      }, REQUEST_MS);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      this.send({ id, method, params });
    });
  }

  // Runs fn after the queries before it, so one query's open files are not closed by another until it is answered.
  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  // Opens each file with the editor's text (didOpen, then didChange with the whole text) and closes the ones the
  // editor no longer holds, so the server reads them from disk again.
  async syncAll(open: Map<string, string>) {
    await this.ready;
    this.touch();
    for (const file of [...this.texts.keys()].filter((f) => !open.has(f))) {
      this.texts.delete(file);
      this.versions.delete(file);
      this.published.delete(file);
      this.notify('textDocument/didClose', { textDocument: { uri: uriOf(file) } });
    }
    for (const [file, text] of open) {
      const last = this.texts.get(file);
      if (last === text) continue;
      const version = (this.versions.get(file) ?? 0) + 1;
      this.texts.set(file, text);
      this.versions.set(file, version);
      const uri = uriOf(file);
      if (last === undefined)
        this.notify('textDocument/didOpen', { textDocument: { uri, languageId: 'python', version, text } });
      else this.notify('textDocument/didChange', { textDocument: { uri, version }, contentChanges: [{ text }] });
    }
  }

  textOf(file: string) {
    return this.texts.get(file) ?? readFileSync(file, 'utf8');
  }

  // The diagnostics published for the file's current text, waiting up to ms for them; the last ones after that.
  diagnostics(file: string, ms = DIAGNOSTICS_MS): Promise<LspDiagnostic[]> {
    const fresh = () => {
      const p = this.published.get(file);
      return p && (p.version === undefined || p.version >= (this.versions.get(file) ?? 0)) ? p.diagnostics : null;
    };
    return new Promise((resolve) => {
      const check = () => {
        const d = fresh();
        if (d === null && this.running) return;
        this.waiters.delete(check);
        clearTimeout(timer);
        resolve(d ?? this.published.get(file)?.diagnostics ?? []);
      };
      const timer = setTimeout(() => {
        this.waiters.delete(check);
        resolve(this.published.get(file)?.diagnostics ?? []);
      }, ms);
      this.waiters.add(check);
      check();
    });
  }
}

type CliDiagnostic = {
  file: string;
  severity: 'error' | 'warning' | 'information';
  message: string;
  range?: Range;
  rule?: string;
};

// The pyright or basedpyright command line tool next to its language server binary.
function cliOf(langserver: string) {
  const dir = path.dirname(langserver);
  const base = path.basename(langserver);
  return path.join(dir, base === 'langserver.index.js' ? 'index.js' : base.replace(/-langserver$/, ''));
}

// Problems in every file of the Python file's pyright project folder from `pyright --outputjson`; on timeout none,
// with more the folder's count of Python files.
export async function pyProjectDiagnostics(root: string, rel: string, ms = PROJECT_MS): Promise<TsReply> {
  const abs = path.resolve(root);
  const folder = projectFolder(abs, safeResolve(abs, rel));
  const bin = langserverPath(folder, abs);
  if (!bin) return { problems: [] };
  const proc = Bun.spawn([cliOf(bin), '--outputjson'], { cwd: folder, stdout: 'pipe', stderr: 'ignore' });
  const timer = setTimeout(() => proc.kill(), ms);
  const out = await new Response(proc.stdout).text();
  await proc.exited;
  clearTimeout(timer);
  if (proc.signalCode) return { problems: [], more: pyFileCount(folder) };
  let list: CliDiagnostic[];
  try {
    list = (JSON.parse(out) as { generalDiagnostics?: CliDiagnostic[] }).generalDiagnostics ?? [];
  } catch {
    return { error: `pyright --outputjson gave no JSON: ${out.slice(0, 200)}` };
  }
  const start = { line: 0, character: 0 };
  return {
    problems: list
      .filter((d) => inside(d.file, abs))
      .map(
        (d): TsProblem => ({
          path: path.relative(abs, d.file),
          ...diagnosticOf({
            range: d.range ?? { start, end: start },
            message: d.message,
            severity: d.severity === 'error' ? 1 : d.severity === 'warning' ? 2 : 3,
            code: d.rule,
          }),
        }),
      ),
  };
}

const servers = new ServerPool<PyServer>();

function serverFor(root: string, file: string) {
  const folder = projectFolder(root, file);
  return servers.get(folder, (onExit) => {
    const bin = langserverPath(folder, root);
    return bin ? new PyServer(root, folder, bin, IDLE_MS, onExit) : null;
  });
}

// Stops the language server of rel's project; the next request starts a fresh one and reopens the editor's buffers.
function restartPy(root: string, rel: string): TsReply {
  const folder = projectFolder(root, safeResolve(root, rel));
  return { restarted: servers.stop(folder) };
}

const relSpan = (server: PyServer, file: string, range: Range, text?: string): TsSpan => ({
  path: path.relative(server.root, file),
  ...spanOf(range),
  ...(text !== undefined && { text }),
});

// Hover markdown as the signature (the first code block) and the docs after it.
function hoverOf(contents: unknown) {
  const parts = Array.isArray(contents) ? contents : [contents];
  const md = parts
    .map((c) => (typeof c === 'string' ? c : ((c as { value?: string })?.value ?? '')))
    .join('\n\n')
    .trim();
  const code = /```\w*\n([\s\S]*?)\n```/.exec(md);
  if (!code) return md ? { kind: '', text: md, docs: '' } : null;
  const docs = md
    .slice(code.index + code[0].length)
    .replace(/^\s*---\s*/, '')
    .trim();
  return { kind: '', text: code[1].trim(), docs };
}

const locations = (r: unknown): { file: string; range: Range }[] =>
  (Array.isArray(r) ? r : r ? [r] : []).map((l: Location | LocationLink) =>
    'targetUri' in l
      ? { file: fileOf(l.targetUri), range: l.targetSelectionRange }
      : { file: fileOf(l.uri), range: l.range },
  );

const diagnosticOf = (d: LspDiagnostic): TsDiagnostic => ({
  ...spanOf(d.range),
  message: d.message,
  code: typeof d.code === 'number' ? d.code : 0,
  ...(typeof d.code === 'string' && { rule: d.code }),
  severity: d.severity === 1 ? 'error' : d.severity === 2 ? 'warning' : 'info',
});

function editsOf(root: string, edit: WorkspaceEdit | null): TsFileEdits[] {
  const byUri: [string, TextEdit[]][] = edit?.documentChanges
    ? edit.documentChanges.flatMap((c) => (c.textDocument && c.edits ? [[c.textDocument.uri, c.edits]] : []))
    : Object.entries(edit?.changes ?? {});
  return byUri
    .map(([uri, edits]) => ({ file: fileOf(uri), edits }))
    .filter((f) => inside(f.file, root))
    .map((f) => ({
      path: path.relative(root, f.file),
      edits: f.edits.map((e) => ({ ...spanOf(e.range), insert: e.newText })),
    }));
}

type Markup = string | { kind?: string; value: string } | undefined;
type CompletionItem = {
  label: string;
  kind?: number;
  sortText?: string;
  insertText?: string;
  textEdit?: { newText: string };
  labelDetails?: { description?: string };
  detail?: string;
  documentation?: Markup;
  additionalTextEdits?: TextEdit[];
};
type SignatureHelp = {
  signatures: {
    label: string;
    documentation?: Markup;
    parameters?: { label: string | [number, number]; documentation?: Markup }[];
    activeParameter?: number;
  }[];
  activeSignature?: number;
  activeParameter?: number;
};
type DocumentSymbol = { name: string; kind: number; range: Range; selectionRange: Range; children?: DocumentSymbol[] };
type SymbolInformation = {
  name: string;
  kind: number;
  location: { uri: string; range?: Range };
  containerName?: string;
};

// LSP completion item kinds as tsserver kind names (index = kind number).
const COMPLETION_KINDS = [
  '',
  '',
  'method',
  'function',
  'class',
  'property',
  'var',
  'class',
  'interface',
  'module',
  'property',
  '',
  '',
  'enum',
  'keyword',
  '',
  '',
  '',
  '',
  '',
  'enum member',
  'const',
  'class',
  '',
  '',
  'type',
];
// LSP symbol kinds as tsserver kind names (index = kind number).
const SYMBOL_KINDS = [
  '',
  'module',
  'module',
  'module',
  'module',
  'class',
  'method',
  'property',
  'property',
  'constructor',
  'enum',
  'interface',
  'function',
  'var',
  'const',
  'const',
  'const',
  'const',
  'var',
  'var',
  'property',
  'const',
  'enum member',
  'class',
  'property',
  'function',
  'type',
];

const markupText = (m: Markup) => (typeof m === 'string' ? m : (m?.value ?? '')).trim();

// Where pyright's own symbols of the venv or site-packages live, left out of ⌘T.
const LIBRARY = /\/(\.venv|venv|site-packages|node_modules|typeshed[^/]*)\//;

type Ask = {
  server: PyServer;
  file: string;
  text: string;
  pos: number;
  name?: string;
  entry?: TsCompletionEntry;
  end?: number;
  at?: Pos;
};
const docAt = (a: Ask) => ({ textDocument: { uri: uriOf(a.file) }, position: a.at ?? posAt(a.text, a.pos) });

async function spans(a: Ask, method: string, withText = false): Promise<TsReply> {
  const r = await a.server.request<unknown>(method, {
    ...docAt(a),
    ...(method === 'textDocument/references' && { context: { includeDeclaration: true } }),
  });
  return {
    spans: locations(r)
      .filter((l) => inside(l.file, a.server.root))
      .map((l) =>
        relSpan(
          a.server,
          l.file,
          l.range,
          withText ? (a.server.textOf(l.file).split('\n')[l.range.start.line] ?? '').trim() : undefined,
        ),
      ),
  };
}

const completionOf = (item: CompletionItem): TsCompletion => {
  const insert = item.textEdit?.newText ?? item.insertText;
  return {
    name: item.label,
    kind: COMPLETION_KINDS[item.kind ?? 0] ?? '',
    sort: item.sortText ?? '',
    ...(insert !== undefined && insert !== item.label && { insert }),
    ...(item.labelDetails?.description && { module: item.labelDetails.description }),
    data: item,
    ...(item.additionalTextEdits?.length && { action: true as const }),
  };
};

async function completions(a: Ask): Promise<TsReply> {
  const r = await a.server.request<CompletionItem[] | { items: CompletionItem[] } | null>(
    'textDocument/completion',
    docAt(a),
  );
  return { completions: (Array.isArray(r) ? r : (r?.items ?? [])).map(completionOf) };
}

// The item's signature (the docs' first code block, else its detail), docs and auto-import edits as offsets of text.
async function completionDetails(a: Ask): Promise<TsReply> {
  const item = a.entry?.data as CompletionItem | undefined;
  if (!item) return { details: null };
  const r = await a.server.request<CompletionItem | null>('completionItem/resolve', item).catch(() => null);
  const full = { ...item, ...r };
  const doc = markupText(full.documentation);
  const code = doc.includes('```') ? hoverOf(doc) : null;
  return {
    details: {
      text: code?.text || full.detail || full.label,
      docs: code ? code.docs : doc,
      edits: (full.additionalTextEdits ?? []).map((e) => ({
        from: offsetAt(a.text, e.range.start),
        to: offsetAt(a.text, e.range.end),
        insert: e.newText,
      })),
    },
  };
}

// The active signature with its active parameter located in the label; null outside a call.
async function signatureHelp(a: Ask): Promise<TsReply> {
  const h = await a.server.request<SignatureHelp | null>('textDocument/signatureHelp', docAt(a));
  const sig = h?.signatures[h.activeSignature ?? 0];
  if (!sig) return { signature: null };
  const param = sig.parameters?.[sig.activeParameter ?? h.activeParameter ?? 0];
  let [from, to] = [0, 0];
  if (Array.isArray(param?.label)) [from, to] = param.label;
  else if (param?.label) {
    from = Math.max(0, sig.label.indexOf(param.label));
    to = from + param.label.length;
  }
  return {
    signature: {
      text: sig.label,
      from,
      to,
      param: markupText(param?.documentation),
      docs: markupText(sig.documentation),
    },
  };
}

// The file's symbols in document order, nested ones one depth deeper.
async function navtree(a: Ask): Promise<TsReply> {
  const r = await a.server.request<(DocumentSymbol | SymbolInformation)[] | null>('textDocument/documentSymbol', {
    textDocument: { uri: uriOf(a.file) },
  });
  const symbols: TsSymbol[] = [];
  const walk = (items: (DocumentSymbol | SymbolInformation)[], depth: number) => {
    for (const s of items) {
      const [range, at] = 'location' in s ? [s.location.range, s.location.range] : [s.range, s.selectionRange];
      if (!range || !at) continue;
      symbols.push({
        name: s.name,
        kind: SYMBOL_KINDS[s.kind] ?? '',
        line: at.start.line + 1,
        col: at.start.character + 1,
        depth,
        endLine: range.end.line + 1,
        endCol: range.end.character + 1,
      });
      if ('children' in s && s.children) walk(s.children, depth + 1);
    }
  };
  walk(r ?? [], 0);
  return { symbols: symbols.sort((x, y) => x.line - y.line || x.col - y.col) };
}

// Symbols of the project matching the query, the venv and installed packages left out.
async function navto(a: Ask): Promise<TsReply> {
  if (!a.name) return { error: 'navto needs a name' };
  const r = await a.server.request<SymbolInformation[] | null>('workspace/symbol', { query: a.name });
  return {
    symbols: (r ?? [])
      .map((s) => ({ s, file: fileOf(s.location.uri) }))
      .filter(({ file }) => inside(file, a.server.root) && !LIBRARY.test(file))
      .slice(0, 200)
      .map(({ s, file }) => ({
        name: s.name,
        kind: SYMBOL_KINDS[s.kind] ?? '',
        line: (s.location.range?.start.line ?? 0) + 1,
        col: (s.location.range?.start.character ?? 0) + 1,
        depth: 0,
        path: path.relative(a.server.root, file),
        ...(s.containerName && { container: s.containerName }),
      })),
  };
}

type CallItem = { name: string; kind: number; uri: string; selectionRange: Range };

const callOf = (root: string, item: CallItem, sites: Range[], siteFile: string): TsCall => {
  const file = fileOf(item.uri);
  const at = item.selectionRange.start;
  const site = sites[0]?.start ?? at;
  return {
    name: item.name,
    kind: SYMBOL_KINDS[item.kind] ?? '',
    path: path.relative(root, file),
    line: at.line + 1,
    col: at.character + 1,
    count: sites.length,
    site: { path: path.relative(root, sites.length ? siteFile : file), line: site.line + 1, col: site.character + 1 },
  };
};

// The functions at the position for the call hierarchy's roots, then the callers of one (incoming) or the functions
// it calls (outgoing), in tsserver's reply shape; functions outside the project or in the venv are left out.
async function callHierarchy(a: Ask, dir?: 'in' | 'out'): Promise<TsReply> {
  const root = a.server.root;
  const own = (item: CallItem) => {
    const file = fileOf(item.uri);
    return inside(file, root) && !LIBRARY.test(file);
  };
  const items = (await a.server.request<CallItem[] | null>('textDocument/prepareCallHierarchy', docAt(a))) ?? [];
  if (!dir) return { calls: items.filter(own).map((i) => callOf(root, i, [], fileOf(i.uri))) };
  const [item] = items;
  if (!item) return { calls: [] };
  if (dir === 'in') {
    const r = await a.server.request<{ from: CallItem; fromRanges: Range[] }[] | null>('callHierarchy/incomingCalls', {
      item,
    });
    return {
      calls: (r ?? []).filter((c) => own(c.from)).map((c) => callOf(root, c.from, c.fromRanges, fileOf(c.from.uri))),
    };
  }
  const r = await a.server.request<{ to: CallItem; fromRanges: Range[] }[] | null>('callHierarchy/outgoingCalls', {
    item,
  });
  return { calls: (r ?? []).filter((c) => own(c.to)).map((c) => callOf(root, c.to, c.fromRanges, a.file)) };
}

type InlayHint = {
  position: Pos;
  label: string | { value: string }[];
  kind?: number;
  paddingLeft?: boolean;
  paddingRight?: boolean;
};

// The hints between the offsets pos and end, when the server has them (basedpyright does, pyright does not).
async function inlayHints(a: Ask): Promise<TsReply> {
  if (!(await a.server.capabilities).inlayHintProvider) return { hints: [] };
  const end = Math.min(a.end ?? a.text.length, a.text.length);
  const r = await a.server.request<InlayHint[] | null>('textDocument/inlayHint', {
    textDocument: { uri: uriOf(a.file) },
    range: { start: posAt(a.text, Math.min(a.pos, end)), end: posAt(a.text, end) },
  });
  return {
    hints: (r ?? []).map(
      (h): TsInlayHint => ({
        pos: offsetAt(a.text, h.position),
        text: typeof h.label === 'string' ? h.label : h.label.map((p) => p.value).join(''),
        kind: h.kind === 2 ? 'parameter' : 'type',
        ...(h.paddingLeft && { before: true as const }),
        ...(h.paddingRight && { after: true as const }),
      }),
    ),
  };
}

// The semantic tokens between the offsets pos and end when the server has them (basedpyright does), LSP's relative
// lines and characters turned into offsets of the text.
async function semanticTokens(a: Ask): Promise<TsReply> {
  const provider = (await a.server.capabilities).semanticTokensProvider;
  if (!provider?.range) return { semantic: { types: [], modifiers: [], data: [] } };
  const end = Math.min(a.end ?? a.text.length, a.text.length);
  const r = await a.server.request<{ data: number[] } | null>('textDocument/semanticTokens/range', {
    textDocument: { uri: uriOf(a.file) },
    range: { start: posAt(a.text, Math.min(a.pos, end)), end: posAt(a.text, end) },
  });
  const raw = r?.data ?? [];
  const data: number[] = [];
  let lineStart = 0;
  let char = 0;
  for (let i = 0; i + 4 < raw.length; i += 5) {
    for (let n = 0; n < raw[i]; n++) lineStart = a.text.indexOf('\n', lineStart) + 1;
    char = raw[i] ? raw[i + 1] : char + raw[i + 1];
    data.push(lineStart + char, raw[i + 2], raw[i + 3], raw[i + 4]);
  }
  return { semantic: { types: provider.legend.tokenTypes, modifiers: provider.legend.tokenModifiers, data } };
}

// The server's organize imports command when it lists one (older pyright's pyright.organizeimports), applied
// through the workspace/applyEdit requests it sends back.
async function organizeImports(a: Ask): Promise<TsReply> {
  const { executeCommandProvider } = await a.server.capabilities;
  const command = executeCommandProvider?.commands?.find((c) => /\.organizeimports$/i.test(c));
  if (!command) return { error: NO_SORTER };
  a.server.takeApplied();
  await a.server.request('workspace/executeCommand', { command, arguments: [uriOf(a.file)] });
  return { edits: a.server.takeApplied().flatMap((e) => editsOf(a.server.root, e)) };
}

const NO_SORTER = 'Organize Imports for Python needs ruff';

type Command = { title: string; command: string; arguments?: unknown[] };
type CodeAction = { title: string; edit?: WorkspaceEdit; command?: Command };

// The server's quick fixes for the diagnostics at the caret (basedpyright's auto-imports and ignore comments; pyright
// offers none), each action's edit or the workspace/applyEdit its command sends back.
async function codeFixes(a: Ask): Promise<TsReply> {
  const pos = posAt(a.text, a.pos);
  const before = (x: Pos, y: Pos) => x.line < y.line || (x.line === y.line && x.character <= y.character);
  const diagnostics = (await a.server.diagnostics(a.file)).filter(
    (d) => before(d.range.start, pos) && before(pos, d.range.end),
  );
  if (!diagnostics.length) return { fixes: [] };
  const r = await a.server.request<(CodeAction | Command)[] | null>('textDocument/codeAction', {
    textDocument: { uri: uriOf(a.file) },
    range: { start: pos, end: pos },
    context: { diagnostics, only: ['quickfix'] },
  });
  const fixes: TsFix[] = [];
  for (const action of r ?? []) {
    const command = typeof action.command === 'string' ? (action as Command) : action.command;
    let files = 'edit' in action ? editsOf(a.server.root, action.edit ?? null) : [];
    if (!files.length && command) {
      a.server.takeApplied();
      await a.server.request('workspace/executeCommand', { command: command.command, arguments: command.arguments });
      files = a.server.takeApplied().flatMap((e) => editsOf(a.server.root, e));
    }
    if (files.length && !fixes.some((f) => f.description === action.title))
      fixes.push({ description: action.title, files });
  }
  return { fixes };
}

// The one edit that turns text into next: the part between their common start and end.
function diffEdit(text: string, next: string) {
  let from = 0;
  while (from < text.length && text[from] === next[from]) from++;
  let back = 0;
  while (back < text.length - from && back < next.length - from && text.at(-1 - back) === next.at(-1 - back)) back++;
  return {
    ...spanOf({ start: posAt(text, from), end: posAt(text, text.length - back) }),
    insert: next.slice(from, next.length - back),
  };
}

// Organize Imports through ruff's import sorting rules (I) on the text, or null when the project and PATH have no ruff.
export async function ruffImports(root: string, rel: string, text: string): Promise<TsReply | null> {
  const file = safeResolve(root, rel);
  const own = projectRuff(root, file);
  const ruff = own === 'ruff' ? Bun.which('ruff') : own;
  if (!ruff) return null;
  const args = ['check', '--select', 'I', '--fix', '--exit-zero', '--quiet', `--stdin-filename=${file}`, '-'];
  const r = await runFormatter({ tool: 'ruff', cmd: ruff, args, cwd: path.dirname(file) }, text);
  if ('error' in r) return { error: r.error };
  return { edits: [{ path: path.relative(root, file), edits: r.text === text ? [] : [diffEdit(text, r.text)] }] };
}

const OPS: Partial<Record<TsOp, (a: Ask) => Promise<TsReply>>> = {
  completions,
  inlayHints,
  semanticTokens,
  organizeImports,
  callHierarchy: (a) => callHierarchy(a),
  callsIncoming: (a) => callHierarchy(a, 'in'),
  callsOutgoing: (a) => callHierarchy(a, 'out'),
  completionDetails,
  signatureHelp,
  navtree,
  navto,
  quickinfo: async (a) => ({
    info: hoverOf((await a.server.request<{ contents: unknown } | null>('textDocument/hover', docAt(a)))?.contents),
  }),
  definition: (a) => spans(a, 'textDocument/definition'),
  typeDefinition: (a) => spans(a, 'textDocument/typeDefinition'),
  references: (a) => spans(a, 'textDocument/references', true),
  highlights: async (a) => {
    const r = await a.server.request<{ range: Range; kind?: number }[] | null>(
      'textDocument/documentHighlight',
      docAt(a),
    );
    return {
      highlights: (r ?? []).map((h) => ({
        from: offsetAt(a.text, h.range.start),
        to: offsetAt(a.text, h.range.end),
        write: h.kind === 3,
      })),
    };
  },
  rename: async (a) => {
    if (!a.name) return { error: 'rename needs a name' };
    const r = await a.server.request<WorkspaceEdit | null>('textDocument/rename', { ...docAt(a), newName: a.name });
    const files = editsOf(a.server.root, r);
    return files.length ? { rename: files } : { error: 'This symbol cannot be renamed' };
  },
  diagnostics: async (a) => ({
    diagnostics: (await a.server.diagnostics(a.file)).filter((d) => (d.severity ?? 1) <= 3).map(diagnosticOf),
  }),
  // ruff's fix all comes from /api/lint.
  codeFixes,
  refactors: async () => ({ refactors: [] }),
};

// The answer when no language server is found: nothing to show, so the editor stays quiet.
const NONE: Partial<Record<TsOp, TsReply>> = {
  quickinfo: { info: null },
  definition: { spans: [] },
  typeDefinition: { spans: [] },
  references: { spans: [] },
  highlights: { highlights: [] },
  diagnostics: { diagnostics: [] },
  codeFixes: { fixes: [] },
  signatureHelp: { signature: null },
  completionDetails: { details: null },
  navto: { symbols: [] },
  refactors: { refactors: [] },
  inlayHints: { hints: [] },
  semanticTokens: { semantic: { types: [], modifiers: [], data: [] } },
  callHierarchy: { calls: [] },
  callsIncoming: { calls: [] },
  callsOutgoing: { calls: [] },
  organizeImports: { error: NO_SORTER },
};

// Answers one language request for a Python file in root through its project's pyright, using the editor's unsaved
// text for it and the other unsaved Python files in others; item asks at a line and column of another file (a call
// hierarchy entry).
export async function pyQuery(
  server: PyServer | null,
  rel: string,
  text: string,
  op: TsOp,
  pos = 0,
  name?: string,
  others: TsBuffer[] = [],
  entry?: TsCompletionEntry,
  end?: number,
  item?: TsCallLoc,
): Promise<TsReply> {
  const run = OPS[op];
  if (!server) return NONE[op] ?? { error: 'No Python language server (pyright-langserver) found' };
  if (!run) return { error: `${op} is not available for Python` };
  const file = safeResolve(server.root, item?.path ?? rel);
  if (item && !PY_FILE.test(file)) return { error: 'not a Python file' };
  const at = item && { line: item.line - 1, character: item.col - 1 };
  return server.exclusive(async () => {
    try {
      const open = new Map<string, string>();
      for (const o of others) {
        const f = safeResolve(server.root, o.path);
        if (PY_FILE.test(f) && inside(f, server.folder)) open.set(f, o.text);
      }
      if (!item) open.set(file, text);
      else if (!open.has(file) && inside(file, server.folder)) open.set(file, readFileSync(file, 'utf8'));
      await server.syncAll(open);
      return await run({ server, file, text: open.get(file) ?? text, pos, name, entry, end, at });
    } catch (err) {
      return { error: errText(err) };
    }
  });
}

export function pyRequest(
  root: string,
  rel: string,
  text: string,
  op: TsOp,
  pos?: number,
  name?: string,
  others?: TsBuffer[],
  entry?: TsCompletionEntry,
  end?: number,
  item?: TsCallLoc,
) {
  const abs = path.resolve(root);
  if (op === 'projectDiagnostics') return pyProjectDiagnostics(abs, rel);
  if (op === 'restart') return Promise.resolve(restartPy(abs, rel));
  const ask = () => pyQuery(serverFor(abs, safeResolve(abs, rel)), rel, text, op, pos, name, others, entry, end, item);
  if (op !== 'organizeImports') return ask();
  return ruffImports(abs, rel, text).then((r) => r ?? ask());
}
