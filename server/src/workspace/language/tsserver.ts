import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { Subprocess } from 'bun';
import type {
  TsCompletionEntry,
  TsDiagnostic,
  TsEdit,
  TsFileEdits,
  TsFix,
  TsCall,
  TsCallLoc,
  TsInlayHint,
  TsOp,
  TsProblem,
  TsPaste,
  TsRefactorPick,
  TsReply,
  TsSpan,
  TsSymbol,
} from '../../../../shared/protocol.js';
import { errText, inside } from '../../../../shared/util.js';
import { safeResolve } from '../paths.js';

type Loc = { line: number; offset: number };
type FileSpan = { file: string; start: Loc; end: Loc };
type Pending = { resolve: (body: unknown) => void; reject: (err: Error) => void; timer: Timer };

const IDLE_MS = 10 * 60_000;
// Live language servers per kind, and tsserver's heap limit (VS Code's typescript.tsserver.maxTsServerMemory default).
export const MAX_SERVERS = 3;
const TSSERVER_MEMORY_MB = 3072;
const REQUEST_MS = 30_000;
const PROJECT_MS = 60_000;
const OWN_TSSERVER = path.resolve(import.meta.dir, '../../../../web/node_modules/typescript/lib/tsserver.js');
export const TS_FILE = /\.(c|m)?(j|t)sx?$/;

// The repo's own tsserver.js, else AgentView's.
export function tsserverPath(root: string) {
  const own = path.join(root, 'node_modules/typescript/lib/tsserver.js');
  return existsSync(own) ? own : OWN_TSSERVER;
}

// Node on PATH, else Bun: Bun ignores --max-old-space-size, Node caps the heap with it.
export function tsserverRuntime(which: (name: string) => string | null = Bun.which) {
  return which('node') ?? process.execPath;
}

const endOf = (text: string): Loc => {
  const lines = text.split('\n');
  return { line: lines.length, offset: lines[lines.length - 1].length + 1 };
};

const locAt = (text: string, pos: number): Loc => {
  const before = text.slice(0, pos).split('\n');
  return { line: before.length, offset: before[before.length - 1].length + 1 };
};

const offsetAt = (text: string, loc: Loc) => {
  let at = 0;
  for (let n = 1; n < loc.line; n++) at = text.indexOf('\n', at) + 1;
  return at + loc.offset - 1;
};

// A VS Code settings or snippets file's JSON, comments and trailing commas dropped; {} when missing or unreadable.
export function readJsonc(file: string): Record<string, unknown> {
  try {
    const text = readFileSync(file, 'utf8')
      .replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, s) => s ?? '')
      .replace(/,(\s*[}\]])/g, '$1');
    return JSON.parse(text) ?? {};
  } catch {
    return {};
  }
}

// tsserver's inlay hint preferences from the project's .vscode/settings.json typescript.inlayHints.* keys, defaulting
// to parameter names of literal arguments, variable, property and return types.
export function inlayPreferences(root: string) {
  const s = readJsonc(path.join(root, '.vscode/settings.json'));
  const get = <T>(key: string, fallback: T): T => {
    const v = s[`typescript.inlayHints.${key}`];
    return typeof v === typeof fallback ? (v as T) : fallback;
  };
  return {
    includeInlayParameterNameHints: get('parameterNames.enabled', 'literals'),
    includeInlayParameterNameHintsWhenArgumentMatchesName: !get('parameterNames.suppressWhenArgumentMatchesName', true),
    includeInlayFunctionParameterTypeHints: get('parameterTypes.enabled', false),
    includeInlayVariableTypeHints: get('variableTypes.enabled', true),
    includeInlayVariableTypeHintsWhenTypeMatchesName: !get('variableTypes.suppressWhenTypeMatchesName', true),
    includeInlayPropertyDeclarationTypeHints: get('propertyDeclarationTypes.enabled', true),
    includeInlayFunctionLikeReturnTypeHints: get('functionLikeReturnTypes.enabled', true),
    includeInlayEnumMemberValueHints: get('enumMemberValues.enabled', false),
  };
}

// One tsserver process for a repo root: files are kept open with the editor's text, and it stops when idle.
export class TsServer {
  private proc: Subprocess<'pipe', 'pipe', 'ignore'>;
  private seq = 0;
  private pending = new Map<number, Pending>();
  private texts = new Map<string, string>();
  private idle: Timer | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  exited: Promise<number>;

  constructor(
    readonly root: string,
    private idleMs = IDLE_MS,
    onExit?: () => void,
  ) {
    this.proc = Bun.spawn(
      [
        tsserverRuntime(),
        `--max-old-space-size=${TSSERVER_MEMORY_MB}`,
        tsserverPath(root),
        '--disableAutomaticTypingAcquisition',
        '--suppressDiagnosticEvents',
      ],
      { cwd: root, stdin: 'pipe', stdout: 'pipe', stderr: 'ignore' },
    );
    this.exited = this.proc.exited.then((code) => {
      clearTimeout(this.idle);
      for (const p of this.pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error('tsserver stopped'));
      }
      this.pending.clear();
      onExit?.();
      return code;
    });
    void this.read();
    void this.request('configure', {
      preferences: {
        includeCompletionsForModuleExports: true,
        includeCompletionsWithInsertText: true,
        includeCompletionsWithSnippetText: true,
        allowTextChangesInNewFiles: true,
        provideRefactorNotApplicableReason: true,
        ...inlayPreferences(root),
      },
    }).catch(() => undefined);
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

  // tsserver frames each message with a Content-Length header; the JSON itself is one line.
  private async read() {
    const decoder = new TextDecoder();
    let buf = '';
    for await (const chunk of this.proc.stdout) {
      buf += decoder.decode(chunk, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const line of lines) if (line.startsWith('{')) this.receive(line);
    }
  }

  private receive(line: string) {
    let msg: { type: string; request_seq: number; success: boolean; body?: unknown; message?: string };
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    const p = msg.type === 'response' ? this.pending.get(msg.request_seq) : undefined;
    if (!p) return;
    this.pending.delete(msg.request_seq);
    clearTimeout(p.timer);
    if (msg.success) p.resolve(msg.body);
    else p.reject(new Error(msg.message ?? 'tsserver request failed'));
  }

  request<T>(command: string, args: object): Promise<T> {
    this.touch();
    const seq = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(seq);
        reject(new Error(`tsserver gave no ${command} reply in ${REQUEST_MS / 1000} seconds`));
      }, REQUEST_MS);
      this.pending.set(seq, { resolve: resolve as (b: unknown) => void, reject, timer });
      this.proc.stdin.write(`${JSON.stringify({ seq, type: 'request', command, arguments: args })}\n`);
      this.proc.stdin.flush();
    });
  }

  isOpen(file: string) {
    return this.texts.has(file);
  }

  // Opens the file with the buffer text, or replaces its text when it changed since the last request.
  async sync(file: string, text: string) {
    const last = this.texts.get(file);
    if (last === text) return;
    this.texts.set(file, text);
    if (last === undefined)
      await this.request('updateOpen', { openFiles: [{ file, fileContent: text, projectRootPath: this.root }] });
    else
      await this.request('updateOpen', {
        changedFiles: [
          { fileName: file, textChanges: [{ start: { line: 1, offset: 1 }, end: endOf(last), newText: text }] },
        ],
      });
  }

  // Runs fn after the queries before it, so one query's open files are not closed by another until it is answered.
  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  // Opens each file with the editor's text and closes the ones the editor no longer holds, so tsserver reads them
  // from disk again.
  async syncAll(open: Map<string, string>) {
    const closed = [...this.texts.keys()].filter((f) => !open.has(f));
    for (const f of closed) this.texts.delete(f);
    if (closed.length) await this.request('updateOpen', { closedFiles: closed });
    for (const [file, text] of open) await this.sync(file, text);
  }
}

// Language server processes by key, at most cap live: starting one more stops the least recently used, whose next
// request starts it again.
export class ServerPool<S extends { running: boolean; stop(): void }> {
  private live = new Map<string, S>();
  constructor(private cap = MAX_SERVERS) {}

  get(key: string, start: (onExit: () => void) => S | null): S | null {
    const s = this.live.get(key);
    this.live.delete(key);
    if (s?.running) {
      this.live.set(key, s);
      return s;
    }
    const fresh = start(() => this.live.get(key) === fresh && this.live.delete(key));
    if (!fresh) return null;
    this.live.set(key, fresh);
    for (const [k, old] of this.live) {
      if (this.live.size <= this.cap) break;
      this.live.delete(k);
      old.stop();
    }
    return fresh;
  }

  stop(key: string) {
    const s = this.live.get(key);
    s?.stop();
    this.live.delete(key);
    return !!s;
  }

  keys() {
    return [...this.live.keys()];
  }
}

const servers = new ServerPool<TsServer>();

export const serverFor = (root: string) =>
  servers.get(root, (onExit) => new TsServer(root, IDLE_MS, onExit)) as TsServer;

const span = (root: string, f: FileSpan): TsSpan => ({
  path: path.relative(root, f.file),
  line: f.start.line,
  col: f.start.offset,
  endLine: f.end.line,
  endCol: f.end.offset,
});

const docText = (doc: unknown) =>
  typeof doc === 'string' ? doc : Array.isArray(doc) ? doc.map((p: { text: string }) => p.text).join('') : '';

// An auto-import's source as the import would name it: './lib' for a file, the package name otherwise.
const moduleName = (file: string, source: string) => {
  if (!path.isAbsolute(source)) return source;
  const rel = path.relative(path.dirname(file), source).replace(/\/index$/, '');
  return rel.startsWith('.') ? rel : `./${rel}`;
};

const docsOf = (doc: unknown, tags: { name: string; text?: unknown }[] = []) =>
  [docText(doc), ...tags.map((t) => `@${t.name} ${docText(t.text)}`.trim())].filter(Boolean).join('\n');

type QuickInfo = {
  kind: string;
  displayString: string;
  documentation: unknown;
  tags?: { name: string; text?: unknown }[];
};
type CompletionInfo = {
  entries: {
    name: string;
    kind: string;
    sortText: string;
    insertText?: string;
    source?: string;
    data?: unknown;
    hasAction?: true;
    isSnippet?: true;
  }[];
};
type CompletionDetails = {
  displayParts: { text: string }[];
  documentation: unknown;
  tags?: { name: string; text?: unknown }[];
  codeActions?: { changes: { fileName: string; textChanges: { start: Loc; end: Loc; newText: string }[] }[] }[];
};
type Diag = { start: Loc; end: Loc; text: string; code: number; category: string };

type At = Loc & { file: string };
type RenameInfo = {
  info: { canRename: boolean; localizedErrorMessage?: string };
  locs: { file: string; locs: { start: Loc; end: Loc; prefixText?: string; suffixText?: string }[] }[];
};

type FileCodeEdits = { fileName: string; textChanges: { start: Loc; end: Loc; newText: string }[] };

// tsserver's edits as project-relative files, files outside the project dropped.
const fileEdits = (root: string, changes: FileCodeEdits[]): TsFileEdits[] =>
  changes
    .filter((c) => inside(c.fileName, root))
    .map((c) => ({
      path: path.relative(root, c.fileName),
      edits: c.textChanges.map((t) => ({
        line: t.start.line,
        col: t.start.offset,
        endLine: t.end.line,
        endCol: t.end.offset,
        insert: t.newText,
      })),
    }));

// Every place the symbol at the caret is named, in files inside the project, each replaced by name.
async function rename(server: TsServer, at: At, name: string): Promise<TsReply> {
  const r = await server.request<RenameInfo>('rename', at);
  if (!r.info.canRename) return { error: r.info.localizedErrorMessage ?? 'This symbol cannot be renamed' };
  return {
    rename: r.locs
      .filter((f) => inside(f.file, server.root))
      .map((f) => ({
        path: path.relative(server.root, f.file),
        edits: f.locs.map((l) => ({
          line: l.start.line,
          col: l.start.offset,
          endLine: l.end.line,
          endCol: l.end.offset,
          insert: `${l.prefixText ?? ''}${name}${l.suffixText ?? ''}`,
        })),
      })),
  };
}

// Syntactic and semantic diagnostics, plus suggestions (an unused import) when asked.
async function diagnosticsOf(server: TsServer, file: string, suggestions = false) {
  const kinds = ['syntacticDiagnosticsSync', 'semanticDiagnosticsSync'];
  if (suggestions) kinds.push('suggestionDiagnosticsSync');
  const lists = await Promise.all(kinds.map((c) => server.request<Diag[]>(c, { file })));
  return lists.flat();
}

const before = (a: Loc, b: Loc) => a.line < b.line || (a.line === b.line && a.offset <= b.offset);

type CodeFix = { description: string; changes: FileCodeEdits[]; fixId?: string; fixAllDescription?: string };

// tsserver's fixes for one diagnostic; none when it has none or fails.
const fixesFor = (server: TsServer, file: string, d: Diag) =>
  server
    .request<CodeFix[]>('getCodeFixes', {
      file,
      startLine: d.start.line,
      startOffset: d.start.offset,
      endLine: d.end.line,
      endOffset: d.end.offset,
      errorCodes: [d.code],
    })
    .catch((): CodeFix[] => []);

const combined = (server: TsServer, file: string, fixId: string) =>
  server
    .request<{ changes: FileCodeEdits[] }>('getCombinedCodeFix', { scope: { type: 'file', args: { file } }, fixId })
    .then((r) => r.changes)
    .catch((): FileCodeEdits[] => []);

// The fixes tsserver offers for each diagnostic that covers the caret, each followed by its fix all in file when that
// changes more than this fix does.
async function codeFixes(server: TsServer, at: At): Promise<TsReply> {
  const diags = (await diagnosticsOf(server, at.file, true)).filter((d) => before(d.start, at) && before(at, d.end));
  const lists = await Promise.all(diags.map((d) => fixesFor(server, at.file, d)));
  const seen = new Set<string>();
  const fixes: TsFix[] = [];
  for (const f of lists.flat()) {
    if (seen.has(f.description)) continue;
    seen.add(f.description);
    fixes.push({ description: f.description, files: fileEdits(server.root, f.changes), fixId: f.fixId });
    if (!f.fixId || seen.has(f.fixId)) continue;
    seen.add(f.fixId);
    const all = await combined(server, at.file, f.fixId);
    if (all.length && JSON.stringify(all) !== JSON.stringify(f.changes))
      fixes.push({
        description: `${f.fixAllDescription ?? f.description} (fix all in file)`,
        files: fileEdits(server.root, all),
        fixId: f.fixId,
      });
  }
  return { fixes };
}

// The text with tsserver's edits to one file applied.
const applied = (text: string, edits: FileCodeEdits['textChanges']) =>
  edits
    .map((e) => ({ from: offsetAt(text, e.start), to: offsetAt(text, e.end), insert: e.newText }))
    .sort((a, b) => b.from - a.from)
    .reduce((t, e) => t.slice(0, e.from) + e.insert + t.slice(e.to), text);

// Applies the combined fix of each fixId in turn (every fix tsserver offers in the file when ids is empty), each on the
// text the last one left; the result is one edit of this file, edits to other files dropped.
async function fixAll(server: TsServer, file: string, text: string, ids: string[]): Promise<TsReply> {
  if (!ids.length) {
    const lists = await Promise.all((await diagnosticsOf(server, file)).map((d) => fixesFor(server, file, d)));
    ids = [...new Set(lists.flat().flatMap((f) => (f.fixId ? [f.fixId] : [])))];
  }
  let now = text;
  for (const id of ids) {
    const mine = (await combined(server, file, id)).filter((c) => c.fileName === file).flatMap((c) => c.textChanges);
    if (!mine.length) continue;
    now = applied(now, mine);
    await server.sync(file, now);
  }
  return { edits: now === text ? [] : [wholeEdit(server.root, file, text, now)] };
}

// One edit from the first to the last character that differ between before and after.
function wholeEdit(root: string, file: string, before: string, after: string): TsFileEdits {
  let start = 0;
  while (start < before.length && before[start] === after[start]) start++;
  let tail = 0;
  while (
    tail < before.length - start &&
    tail < after.length - start &&
    before[before.length - 1 - tail] === after[after.length - 1 - tail]
  )
    tail++;
  const from = locAt(before, start);
  const to = locAt(before, before.length - tail);
  return {
    path: path.relative(root, file),
    edits: [
      {
        line: from.line,
        col: from.offset,
        endLine: to.line,
        endCol: to.offset,
        insert: after.slice(start, after.length - tail),
      },
    ],
  };
}

async function organizeImports(server: TsServer, file: string): Promise<TsReply> {
  const changes = await server.request<FileCodeEdits[]>('organizeImports', { scope: { type: 'file', args: { file } } });
  return { edits: fileEdits(server.root, changes) };
}

type Parts = { text: string }[];
type SignatureHelp = {
  items: {
    prefixDisplayParts: Parts;
    suffixDisplayParts: Parts;
    separatorDisplayParts: Parts;
    parameters: { displayParts: Parts; documentation: unknown }[];
    documentation: unknown;
    tags?: { name: string; text?: unknown }[];
  }[];
  selectedItemIndex: number;
  argumentIndex: number;
};

const joined = (parts: Parts) => parts.map((p) => p.text).join('');

// The signature of the call around the caret, its active parameter located in the text; null outside a call.
async function signatureHelp(server: TsServer, at: At): Promise<TsReply> {
  const h = await server.request<SignatureHelp | undefined>('signatureHelp', at).catch(() => undefined);
  const item = h?.items[h.selectedItemIndex];
  if (!h || !item) return { signature: null };
  let text = joined(item.prefixDisplayParts);
  let from = 0;
  let to = 0;
  item.parameters.forEach((p, i) => {
    if (i) text += joined(item.separatorDisplayParts);
    if (i === h.argumentIndex) from = text.length;
    text += joined(p.displayParts);
    if (i === h.argumentIndex) to = text.length;
  });
  text += joined(item.suffixDisplayParts);
  const param = item.parameters[h.argumentIndex];
  return {
    signature: {
      text,
      from,
      to,
      param: param ? docText(param.documentation) : '',
      docs: docsOf(
        item.documentation,
        item.tags?.filter((t) => t.name !== 'param'),
      ),
    },
  };
}

async function completions(server: TsServer, at: At): Promise<TsReply> {
  const c = await server.request<CompletionInfo | undefined>('completionInfo', at).catch(() => undefined);
  return {
    completions: (c?.entries ?? []).map((e) => ({
      name: e.name,
      kind: e.kind,
      sort: e.sortText,
      ...(e.insertText !== undefined && { insert: e.insertText }),
      ...(e.source && { source: e.source, module: moduleName(at.file, e.source) }),
      ...(e.data !== undefined && { data: e.data }),
      ...(e.hasAction && { action: true as const }),
      ...(e.isSnippet && { snippet: true as const }),
    })),
  };
}

// The entry's signature and docs, and its auto-import edits in this file as offsets in text.
async function completionDetails(server: TsServer, at: At, text: string, entry: TsCompletionEntry): Promise<TsReply> {
  const [d] =
    (await server
      .request<CompletionDetails[] | undefined>('completionEntryDetails', { ...at, entryNames: [entry] })
      .catch(() => undefined)) ?? [];
  if (!d) return { details: null };
  const edits: TsEdit[] = (d.codeActions ?? []).flatMap((a) =>
    a.changes
      .filter((c) => c.fileName === at.file)
      .flatMap((c) =>
        c.textChanges.map((t) => ({ from: offsetAt(text, t.start), to: offsetAt(text, t.end), insert: t.newText })),
      ),
  );
  return {
    details: { text: d.displayParts.map((p) => p.text).join(''), docs: docsOf(d.documentation, d.tags), edits },
  };
}

async function quickinfo(server: TsServer, at: At): Promise<TsReply> {
  const q = await server.request<QuickInfo | undefined>('quickinfo', at).catch(() => undefined);
  if (!q?.displayString) return { info: null };
  return { info: { kind: q.kind, text: q.displayString, docs: docsOf(q.documentation, q.tags) } };
}

async function definition(server: TsServer, at: At, command = 'definition'): Promise<TsReply> {
  const defs = (await server.request<FileSpan[] | undefined>(command, at)) ?? [];
  return { spans: defs.filter((d) => inside(d.file, server.root)).map((d) => span(server.root, d)) };
}

async function references(server: TsServer, at: At): Promise<TsReply> {
  const refs = await server.request<{ refs: (FileSpan & { lineText?: string })[] } | undefined>('references', at);
  return {
    spans: (refs?.refs ?? [])
      .filter((r) => inside(r.file, server.root))
      .map((r) => ({ ...span(server.root, r), text: r.lineText?.trim() ?? '' })),
  };
}

// The imports and requires of file across the project.
async function fileReferences(server: TsServer, file: string): Promise<TsReply> {
  const refs = await server.request<{ refs: (FileSpan & { lineText?: string })[] } | undefined>('fileReferences', {
    file,
  });
  return {
    spans: (refs?.refs ?? [])
      .filter((r) => inside(r.file, server.root))
      .map((r) => ({ ...span(server.root, r), text: r.lineText?.trim() ?? '' })),
  };
}

type Highlights = { file: string; highlightSpans: { start: Loc; end: Loc; kind: string }[] }[];

// Every read and write of the symbol at at in this file, as offsets in text.
async function highlights(server: TsServer, at: At, text: string): Promise<TsReply> {
  const items = await server.request<Highlights | undefined>('documentHighlights', { ...at, filesToSearch: [at.file] });
  return {
    highlights: (items ?? [])
      .filter((i) => i.file === at.file)
      .flatMap((i) => i.highlightSpans)
      .map((h) => ({ from: offsetAt(text, h.start), to: offsetAt(text, h.end), write: h.kind === 'writtenReference' })),
  };
}

const diagnosticOf = (d: Diag): TsDiagnostic => ({
  line: d.start.line,
  col: d.start.offset,
  endLine: d.end.line,
  endCol: d.end.offset,
  message: d.text,
  code: d.code,
  severity: d.category === 'error' ? 'error' : d.category === 'warning' ? 'warning' : 'info',
});

async function diagnostics(server: TsServer, file: string): Promise<TsReply> {
  return { diagnostics: (await diagnosticsOf(server, file)).map(diagnosticOf) };
}

// The diagnostics of every project file of file's tsserver project, open or not, one file at a time until the
// deadline; more when it cut the list short.
async function projectDiagnostics(server: TsServer, file: string, ms = PROJECT_MS): Promise<TsReply> {
  const info = await server.request<{ configFileName: string; fileNames?: string[] }>('projectInfo', {
    file,
    needFileNameList: true,
  });
  const files = (info.fileNames ?? []).filter((f) => TS_FILE.test(f) && inProject(server.root, f)).sort();
  const deadline = Date.now() + ms;
  const problems: TsProblem[] = [];
  for (const [i, f] of files.entries()) {
    if (Date.now() > deadline) return { problems, more: files.length - i };
    const kinds = ['syntacticDiagnosticsSync', 'semanticDiagnosticsSync'];
    const args = { file: f, projectFileName: info.configFileName };
    const lists = await Promise.all(kinds.map((c) => server.request<Diag[]>(c, args).catch(() => [])));
    const rel = path.relative(server.root, f);
    for (const d of lists.flat()) problems.push({ ...diagnosticOf(d), path: rel });
  }
  return { problems };
}

type NavTree = {
  text: string;
  kind: string;
  spans: { start: Loc; end: Loc }[];
  nameSpan?: { start: Loc };
  kindModifiers?: string;
  childItems?: NavTree[];
};

// Every symbol of the file in document order, nested ones one depth deeper; the file's own node is left out.
async function navtree(server: TsServer, file: string): Promise<TsReply> {
  const tree = await server.request<NavTree | undefined>('navtree', { file });
  const symbols: TsSymbol[] = [];
  const walk = (items: NavTree[] | undefined, depth: number) => {
    for (const n of items ?? []) {
      const at = n.nameSpan?.start ?? n.spans[0].start;
      const end = n.spans[0].end;
      if (n.kind !== 'alias')
        symbols.push({
          name: n.text,
          kind: n.kind,
          line: at.line,
          col: at.offset,
          depth,
          endLine: end.line,
          endCol: end.offset,
          ...(n.kindModifiers && { modifiers: n.kindModifiers }),
        });
      walk(n.childItems, depth + 1);
    }
  };
  walk(tree?.childItems, 0);
  return { symbols: symbols.sort((a, b) => a.line - b.line || a.col - b.col) };
}

type NavtoItem = { name: string; kind: string; file: string; start: Loc; containerName?: string };

// Symbols across the project whose name matches the query, files outside the project left out.
async function navto(server: TsServer, file: string, query: string): Promise<TsReply> {
  const items = await server.request<NavtoItem[] | undefined>('navto', {
    file,
    searchValue: query,
    maxResultCount: 200,
  });
  return {
    symbols: (items ?? [])
      .filter((i) => inside(i.file, server.root) && !i.file.includes('/node_modules/'))
      .map((i) => ({
        name: i.name,
        kind: i.kind,
        line: i.start.line,
        col: i.start.offset,
        depth: 0,
        path: path.relative(server.root, i.file),
        ...(i.containerName && { container: i.containerName }),
      })),
  };
}

// The import edits that moving file to the project-relative path to needs, in every file that imports it.
async function fileRename(server: TsServer, file: string, to: string): Promise<TsReply> {
  const changes = await server.request<FileCodeEdits[]>('getEditsForFileRename', {
    oldFilePath: file,
    newFilePath: safeResolve(server.root, to),
  });
  return { edits: fileEdits(server.root, changes) };
}

type LinkedRanges = { ranges: { start: Loc; end: Loc }[] };

// The tag names to edit together at at (a JSX opening tag and its closing tag), as offsets in text.
async function linkedEditing(server: TsServer, at: At, text: string): Promise<TsReply> {
  const r = await server.request<LinkedRanges | undefined>('linkedEditingRange', at).catch(() => undefined);
  return { ranges: (r?.ranges ?? []).map((s) => ({ from: offsetAt(text, s.start), to: offsetAt(text, s.end) })) };
}

type InlayHint = {
  text: string;
  displayParts?: { text: string }[];
  position: Loc;
  kind: 'Type' | 'Parameter' | 'Enum';
  whitespaceBefore?: boolean;
  whitespaceAfter?: boolean;
};

// The inlay hints between the offsets from and to of text, as offsets in it.
async function inlayHints(server: TsServer, file: string, text: string, from: number, to: number): Promise<TsReply> {
  const start = Math.min(from, text.length);
  const items = await server.request<InlayHint[] | undefined>('provideInlayHints', {
    file,
    start,
    length: Math.max(0, Math.min(to, text.length) - start),
  });
  return {
    hints: (items ?? []).map(
      (h): TsInlayHint => ({
        pos: offsetAt(text, h.position),
        text: h.displayParts ? h.displayParts.map((p) => p.text).join('') : h.text,
        kind: h.kind === 'Type' ? 'type' : h.kind === 'Parameter' ? 'parameter' : 'enum',
        ...(h.whitespaceBefore && { before: true as const }),
        ...(h.whitespaceAfter && { after: true as const }),
      }),
    ),
  };
}

// tsserver's 2020 token legend: each span's classification is (type + 1) << 8 | modifier bits.
const TS_TOKEN_TYPES = [
  'class',
  'enum',
  'interface',
  'namespace',
  'typeParameter',
  'type',
  'parameter',
  'variable',
  'enumMember',
  'property',
  'function',
  'member',
];
const TS_TOKEN_MODIFIERS = ['declaration', 'static', 'async', 'readonly', 'defaultLibrary', 'local'];

// tsserver's encoded spans (offset, length, classification) as offset, length, type and modifiers.
function tsTokenQuads(spans: number[]) {
  const data: number[] = [];
  for (let i = 0; i + 2 < spans.length; i += 3) {
    const c = spans[i + 2];
    if (c >> 8 > 0) data.push(spans[i], spans[i + 1], (c >> 8) - 1, c & 255);
  }
  return data;
}

// The semantic tokens between the offsets from and to of text.
async function semanticTokens(
  server: TsServer,
  file: string,
  text: string,
  from: number,
  to: number,
): Promise<TsReply> {
  const start = Math.min(from, text.length);
  const r = await server.request<{ spans: number[] } | undefined>('encodedSemanticClassifications-full', {
    file,
    start,
    length: Math.max(0, Math.min(to, text.length) - start),
    format: '2020',
  });
  return { semantic: { types: TS_TOKEN_TYPES, modifiers: TS_TOKEN_MODIFIERS, data: tsTokenQuads(r?.spans ?? []) } };
}

type CallItem = { name: string; kind: string; file: string; selectionSpan: { start: Loc }; containerName?: string };
type CallSpan = { start: Loc };

const callOf = (root: string, item: CallItem, sites: CallSpan[], siteFile: string): TsCall => {
  const site = sites[0]?.start ?? item.selectionSpan.start;
  const rel = path.relative(root, item.file);
  return {
    name: item.kind === 'module' || item.kind === 'script' ? rel : item.name,
    kind: item.kind,
    path: rel,
    line: item.selectionSpan.start.line,
    col: item.selectionSpan.start.offset,
    ...(item.containerName && { container: item.containerName }),
    count: sites.length,
    site: { path: path.relative(root, sites.length ? siteFile : item.file), line: site.line, col: site.offset },
  };
};

const inProject = (root: string, file: string) => inside(file, root) && !file.includes('/node_modules/');

// The functions at at for the call hierarchy's roots, then the callers of one (incoming) or the functions it calls
// (outgoing), each with its call count and first call site; functions outside the project are left out.
async function callHierarchy(server: TsServer, at: At, dir?: 'in' | 'out'): Promise<TsReply> {
  const root = server.root;
  if (!dir) {
    const r = await server
      .request<CallItem | CallItem[] | undefined>('prepareCallHierarchy', at)
      .catch(() => undefined);
    const items = !r ? [] : Array.isArray(r) ? r : [r];
    return { calls: items.filter((i) => inProject(root, i.file)).map((i) => callOf(root, i, [], i.file)) };
  }
  if (dir === 'in') {
    const r = await server.request<{ from: CallItem; fromSpans: CallSpan[] }[] | undefined>(
      'provideCallHierarchyIncomingCalls',
      at,
    );
    return {
      calls: (r ?? [])
        .filter((c) => inProject(root, c.from.file))
        .map((c) => callOf(root, c.from, c.fromSpans, c.from.file)),
    };
  }
  const r = await server.request<{ to: CallItem; fromSpans: CallSpan[] }[] | undefined>(
    'provideCallHierarchyOutgoingCalls',
    at,
  );
  return {
    calls: (r ?? []).filter((c) => inProject(root, c.to.file)).map((c) => callOf(root, c.to, c.fromSpans, at.file)),
  };
}

// The selection from at to the offset end of text, or the caret alone when nothing is selected.
const rangeOf = (at: At, text: string, end?: number) => {
  if (end === undefined || end <= offsetAt(text, at)) return at;
  const to = locAt(text, end);
  return { file: at.file, startLine: at.line, startOffset: at.offset, endLine: to.line, endOffset: to.offset };
};

type Applicable = {
  name: string;
  actions: { name: string; description: string; notApplicableReason?: string; isInteractive?: boolean }[];
}[];

// The refactors tsserver offers for the selection (extract, move to a new file, convert forms, infer a return type).
async function refactors(server: TsServer, args: object): Promise<TsReply> {
  const list = await server
    .request<Applicable | undefined>('getApplicableRefactors', { ...args, triggerReason: 'invoked' })
    .catch(() => undefined);
  return {
    refactors: (list ?? []).flatMap((r) =>
      r.actions
        .filter((a) => !a.notApplicableReason && !a.isInteractive)
        .map((a) => ({ refactor: r.name, action: a.name, description: a.description })),
    ),
  };
}

type RefactorEdits = { edits: FileCodeEdits[]; renameLocation?: Loc; renameFilename?: string };

// The refactor's edits, the project files it creates, and the location tsserver wants renamed after applying them.
async function refactorEdits(server: TsServer, args: object, pick: TsRefactorPick): Promise<TsReply> {
  const r = await server.request<RefactorEdits | undefined>('getEditsForRefactor', { ...args, ...pick });
  if (!r) return { error: 'This refactor has no edits here' };
  const root = server.root;
  const renameAt =
    r.renameLocation && r.renameFilename && inside(r.renameFilename, root)
      ? { path: path.relative(root, r.renameFilename), line: r.renameLocation.line, col: r.renameLocation.offset }
      : undefined;
  const created = r.edits
    .filter((e) => inside(e.fileName, root) && !server.isOpen(e.fileName) && !existsSync(e.fileName))
    .map((e) => path.relative(root, e.fileName));
  return { refactorEdits: { files: fileEdits(root, r.edits), created, ...(renameAt && { renameAt }) } };
}

// Whether tsserver can add imports when the selection is pasted elsewhere.
async function preparePasteEdits(server: TsServer, at: At, text: string, end = 0): Promise<TsReply> {
  const to = locAt(text, Math.max(end, offsetAt(text, at)));
  // tsserver answers false as a failed request with no content.
  const ok = await server
    .request<boolean>('preparePasteEdits', {
      file: at.file,
      copiedTextSpan: [{ start: { line: at.line, offset: at.offset }, end: to }],
    })
    .catch(() => false);
  return { prepared: ok === true };
}

// The edits of pasting paste.text over at to end: the paste itself and the imports the pasted names need, as offsets
// in text; edits to other files are dropped.
async function pasteEdits(server: TsServer, at: At, text: string, paste: TsPaste, end = 0): Promise<TsReply> {
  const source = paste.from && safeResolve(server.root, paste.from.path);
  const copiedFrom =
    paste.from && source && TS_FILE.test(source)
      ? {
          file: source,
          spans: [
            {
              start: { line: paste.from.line, offset: paste.from.col },
              end: { line: paste.from.endLine, offset: paste.from.endCol },
            },
          ],
        }
      : undefined;
  const r = await server.request<{ edits: FileCodeEdits[] } | undefined>('getPasteEdits', {
    file: at.file,
    pastedText: [paste.text],
    pasteLocations: [
      { start: { line: at.line, offset: at.offset }, end: locAt(text, Math.max(end, offsetAt(text, at))) },
    ],
    ...(copiedFrom && { copiedFrom }),
  });
  return {
    pasteEdits: (r?.edits ?? [])
      .filter((f) => f.fileName === at.file)
      .flatMap((f) =>
        f.textChanges.map((c) => ({ from: offsetAt(text, c.start), to: offsetAt(text, c.end), insert: c.newText })),
      ),
  };
}

type Ask = {
  server: TsServer;
  at: At;
  pos: number;
  text: string;
  entry?: TsCompletionEntry;
  name?: string;
  from: string;
  end?: number;
  refactor?: TsRefactorPick;
  paste?: TsPaste;
};
const OPS: Record<TsOp, (a: Ask) => Promise<TsReply>> = {
  quickinfo: (a) => quickinfo(a.server, a.at),
  completions: (a) => completions(a.server, a.at),
  completionDetails: async (a) =>
    a.entry ? completionDetails(a.server, a.at, a.text, a.entry) : { error: 'completionDetails needs an entry' },
  rename: async (a) => (a.name ? rename(a.server, a.at, a.name) : { error: 'rename needs a name' }),
  codeFixes: (a) => codeFixes(a.server, a.at),
  organizeImports: (a) => organizeImports(a.server, a.at.file),
  fixAll: (a) => fixAll(a.server, a.at.file, a.text, a.name ? a.name.split(',') : []),
  signatureHelp: (a) => signatureHelp(a.server, a.at),
  definition: (a) => definition(a.server, a.at),
  typeDefinition: (a) => definition(a.server, a.at, 'typeDefinition'),
  implementation: (a) => definition(a.server, a.at, 'implementation'),
  sourceDefinition: (a) => definition(a.server, a.at, 'findSourceDefinition'),
  fileReferences: (a) => fileReferences(a.server, a.at.file),
  restart: async (a) => {
    a.server.stop();
    return { restarted: true };
  },
  highlights: (a) => highlights(a.server, a.at, a.text),
  linkedEditing: (a) => linkedEditing(a.server, a.at, a.text),
  references: (a) => references(a.server, a.at),
  diagnostics: (a) => diagnostics(a.server, a.at.file),
  projectDiagnostics: (a) => projectDiagnostics(a.server, a.at.file),
  navtree: (a) => navtree(a.server, a.at.file),
  navto: async (a) => (a.name ? navto(a.server, a.at.file, a.name) : { error: 'navto needs a name' }),
  fileRename: async (a) => (a.name ? fileRename(a.server, a.from, a.name) : { error: 'fileRename needs a path' }),
  inlayHints: (a) => inlayHints(a.server, a.at.file, a.text, a.pos, a.end ?? a.text.length),
  semanticTokens: (a) => semanticTokens(a.server, a.at.file, a.text, a.pos, a.end ?? a.text.length),
  callHierarchy: (a) => callHierarchy(a.server, a.at),
  callsIncoming: (a) => callHierarchy(a.server, a.at, 'in'),
  callsOutgoing: (a) => callHierarchy(a.server, a.at, 'out'),
  refactors: (a) => refactors(a.server, rangeOf(a.at, a.text, a.end)),
  refactorEdits: async (a) =>
    a.refactor
      ? refactorEdits(a.server, rangeOf(a.at, a.text, a.end), a.refactor)
      : { error: 'refactorEdits needs a refactor' },
  preparePasteEdits: (a) => preparePasteEdits(a.server, a.at, a.text, a.end),
  pasteEdits: async (a) =>
    a.paste ? pasteEdits(a.server, a.at, a.text, a.paste, a.end) : { error: 'pasteEdits needs the pasted text' },
};

export type TsBuffer = { path: string; text: string };

// A folder rename opens one TypeScript file inside the folder, so tsserver has the folder's project loaded.
function folderFile(dir: string): { file: string; text: string } | null {
  if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return null;
  const name = readdirSync(dir, { recursive: true, encoding: 'utf8' }).find(
    (n) => TS_FILE.test(n) && !`/${n}`.includes('/node_modules/'),
  );
  return name ? { file: path.join(dir, name), text: readFileSync(path.join(dir, name), 'utf8') } : null;
}

// The location of a call hierarchy entry, its file opened from disk unless the editor has it.
function itemAt(root: string, item: TsCallLoc, open: Map<string, string>): At {
  const file = safeResolve(root, item.path);
  if (!TS_FILE.test(file)) throw new Error('not a TypeScript or JavaScript file');
  if (!open.has(file)) open.set(file, readFileSync(file, 'utf8'));
  return { file, line: item.line, offset: item.col };
}

// Answers one language request for a file in root, using the editor's unsaved text for it and for the other unsaved
// files in others; item asks at a line and column of another file (a call hierarchy entry), read from disk unless open.
export async function tsQuery(
  server: TsServer,
  rel: string,
  text: string,
  op: TsOp,
  pos = 0,
  entry?: TsCompletionEntry,
  name?: string,
  others: TsBuffer[] = [],
  end?: number,
  item?: TsCallLoc,
  refactor?: TsRefactorPick,
  paste?: TsPaste,
): Promise<TsReply> {
  const from = safeResolve(server.root, rel);
  const inFolder = op === 'fileRename' ? folderFile(from) : null;
  const file = inFolder?.file ?? from;
  if (!TS_FILE.test(file)) return { error: 'not a TypeScript or JavaScript file' };
  return server.exclusive(async () => {
    try {
      const open = new Map<string, string>();
      for (const o of others) {
        const f = safeResolve(server.root, o.path);
        if (TS_FILE.test(f)) open.set(f, o.text);
      }
      if (!inFolder) open.set(file, text);
      else if (!open.has(file)) open.set(file, inFolder.text);
      const at = item ? itemAt(server.root, item, open) : { file, ...locAt(open.get(file) ?? text, pos) };
      await server.syncAll(open);
      return await OPS[op]({ server, at, pos, text, entry, name, from, end, refactor, paste });
    } catch (err) {
      return { error: errText(err) };
    }
  });
}

export const tsRequest = (
  root: string,
  rel: string,
  text: string,
  op: TsOp,
  pos?: number,
  entry?: TsCompletionEntry,
  name?: string,
  others?: TsBuffer[],
  end?: number,
  item?: TsCallLoc,
  refactor?: TsRefactorPick,
  paste?: TsPaste,
) => {
  const abs = path.resolve(root);
  if (op === 'restart') return Promise.resolve(restart(abs));
  return tsQuery(serverFor(abs), rel, text, op, pos, entry, name, others, end, item, refactor, paste);
};

// Stops root's tsserver; the next request starts a fresh one and opens the editor's buffers in it again.
export const restart = (root: string): TsReply => ({ restarted: servers.stop(root) });
