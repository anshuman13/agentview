import { isolateHistory } from '@codemirror/commands';
import { ChangeSet, Compartment, type Text } from '@codemirror/state';
import { EditorView, hoverTooltip, keymap, ViewPlugin, type Command } from '@codemirror/view';
import {
  autocompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
  startCompletion,
} from '@codemirror/autocomplete';
import { type Diagnostic, forceLinting, linter, lintGutter } from '@codemirror/lint';
import type {
  LintDiagnostic,
  TsCall,
  TsCallLoc,
  TsCompletion,
  TsCompletionEntry,
  TsFix,
  TsOp,
  TsRefactor,
  TsReply,
  TsSpan,
} from '../../../../../shared/protocol';
import { setUi } from '../../../app/store';
import { openPreview } from '../tabs/tabStore';
import { toast } from '../../../ui';
import { highlightLines, parserFor } from '../../../ui/code/codeHighlight';
import { createStore } from '../../../ui/hooks/createStore';
import { formatTarget } from '../save/format';
import { keyLabel, tsProblems, type EditorCommand } from '../commands';
import { altLetters } from '../keymap';
import { keyOverrides, withOverrides } from '../keys/keybindings';
import { changesOf, isPyFile, isTsFile, offsetOf, requestLintRule, requestLintText, requestTsText } from './tsApi';
import { recordNav } from '../nav/navHistory';
import { hoverKey } from './showHover';
import { signatureHelp } from './signatureHelp';
import { symbolHighlights } from './symbolHighlights';
import { inlayHints } from './inlayHints';
import { codeLens } from './codeLens';
import { semanticTokens } from './semanticTokens';
import { pasteImports } from './pasteImports';
import { applySnippet, snippetSource } from '../snippets/snippets';
import { emmetSource } from '../emmet/emmet';
import { wordBasedSuggestions } from '../settings';
import { wordSource } from '../wordCompletions';
import { peekWidget, setPeek } from './peek';
import {
  diagSource,
  lintProblems,
  nextProblemCmd,
  prevProblemCmd,
  setFileProblems,
  type Problem,
} from '../problems/problemStore';

export { changesOf, hasLanguageServer, isPyFile, isTsFile, offsetOf } from './tsApi';

// The references panel under the editor: the spans of the symbol at the caret, or null when closed.
export const tsReferences = createStore<{ view: EditorView; name: string; spans: TsSpan[] } | null>(null);
// The call hierarchy panel: the functions at the caret, listed with their callers (in) or the calls they make (out).
export type CallDir = 'in' | 'out';
export const tsCalls = createStore<{ view: EditorView; dir: CallDir; roots: TsCall[] } | null>(null);

// The callers of item, or the functions it calls; empty when tsserver has no answer.
export async function loadCalls(view: EditorView, dir: CallDir, item: TsCallLoc): Promise<TsCall[]> {
  const target = view.state.facet(formatTarget);
  if (!target) return [];
  const op = dir === 'in' ? 'callsIncoming' : 'callsOutgoing';
  const r = await requestTsText(target, op, view.state.doc.toString(), { item });
  return r && 'calls' in r ? r.calls : [];
}

// The open rename input: the symbol's start and its current name.
export const tsRename = createStore<{ view: EditorView; from: number; name: string } | null>(null);

// The Quick Fix and Refactor picker: the fixes tsserver offers at pos, then the refactors for the selection from-to.
export type TsActions = {
  view: EditorView;
  title: string;
  pos: number;
  fixes: TsFix[];
  refactors: TsRefactor[];
  from: number;
  to: number;
  actions?: { label: string; run: () => void }[];
};
export const tsFixes = createStore<TsActions | null>(null);

export function requestTs(
  view: EditorView,
  op: TsOp,
  pos?: number,
  entry?: TsCompletionEntry,
  text = view.state.doc.toString(),
  name?: string,
): Promise<TsReply | null> {
  const target = view.state.facet(formatTarget);
  return target ? requestTsText(target, op, text, { pos, entry, name }) : Promise.resolve(null);
}

// Moves the caret to a span in this file, or opens the other file at its line, as a preview tab from the references list.
export function openSpan(view: EditorView, span: TsSpan, preview = false) {
  if (span.path === view.state.facet(formatTarget)?.path) {
    recordNav();
    const pos = offsetOf(view.state.doc, span.line, span.col);
    view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
    view.focus();
  } else if (span.path.startsWith('../') || span.path.startsWith('/')) toast(`${span.path} is outside the project`);
  else if (preview) openPreview(span.path, { openLine: span.line });
  else setUi({ openFile: span.path, openLine: span.line, follow: false });
}

const wordAt = (view: EditorView, pos: number) => {
  const w = view.state.wordAt(pos);
  return w ? view.state.sliceDoc(w.from, w.to) : '';
};

async function goToDefinition(view: EditorView, pos: number) {
  const r = await requestTs(view, 'definition', pos);
  if (r && 'spans' in r && r.spans.length) openSpan(view, r.spans[0]);
  else if (r) toast(`No definition found for '${wordAt(view, pos)}'`);
}

async function goToTypeDefinition(view: EditorView, pos: number) {
  const r = await requestTs(view, 'typeDefinition', pos);
  if (r && 'spans' in r && r.spans.length) openSpan(view, r.spans[0]);
  else if (r) toast(`No type definition found for '${wordAt(view, pos)}'`);
}

async function findReferences(view: EditorView, pos: number, op: TsOp = 'references') {
  const r = await requestTs(view, op, pos);
  if (!r || !('spans' in r)) return;
  if (op === 'implementation' && r.spans.length === 1) openSpan(view, r.spans[0]);
  else tsReferences.set({ view, name: wordAt(view, pos), spans: r.spans });
}

async function showCallHierarchy(view: EditorView, pos: number) {
  const r = await requestTs(view, 'callHierarchy', pos);
  if (r && 'calls' in r && r.calls.length) tsCalls.set({ view, dir: tsCalls.get()?.dir ?? 'in', roots: r.calls });
  else if (r) toast(`No call hierarchy for '${wordAt(view, pos)}'`);
}

const callHierarchyCmd: Command = (view) => {
  void showCallHierarchy(view, view.state.selection.main.head);
  return true;
};

async function peekAt(view: EditorView, pos: number, kind: 'definition' | 'references') {
  const r = await requestTs(view, kind, pos);
  const spans = r && 'spans' in r ? r.spans : [];
  const name = wordAt(view, pos);
  if (!spans.length) {
    if (r) toast(kind === 'definition' ? `No definition found for '${name}'` : `No references to '${name}'`);
    return;
  }
  view.dispatch({ effects: setPeek.of({ at: pos, target: { kind, name, spans } }) });
}

const peek = peekWidget(openSpan);

const peekCmd: Command = (view) => {
  void peekAt(view, view.state.selection.main.head, 'definition');
  return true;
};
const peekReferencesCmd: Command = (view) => {
  void peekAt(view, view.state.selection.main.head, 'references');
  return true;
};
const definitionCmd: Command = (view) => {
  void goToDefinition(view, view.state.selection.main.head);
  return true;
};
const referencesCmd: Command = (view) => {
  void findReferences(view, view.state.selection.main.head);
  return true;
};
const typeDefinitionCmd: Command = (view) => {
  void goToTypeDefinition(view, view.state.selection.main.head);
  return true;
};
const implementationsCmd: Command = (view) => {
  void findReferences(view, view.state.selection.main.head, 'implementation');
  return true;
};

const highlights = symbolHighlights(async (view, pos) => {
  const r = await requestTs(view, 'highlights', pos);
  return r && 'highlights' in r ? r.highlights : [];
});

// The signature as highlighted code, then the docs.
async function hoverCard(text: string, docs: string, lang = 'ts') {
  const dom = document.createElement('div');
  dom.className = 'cd-ts-hover';
  const code = dom.appendChild(document.createElement('pre'));
  const parser = await parserFor(`hover.${lang}`);
  const lines = parser ? highlightLines(text, parser) : text.split('\n').map((t) => [{ text: t, cls: '' }]);
  lines.forEach((line, n) => {
    if (n) code.append('\n');
    for (const s of line) {
      const span = code.appendChild(document.createElement('span'));
      if (s.cls) span.className = s.cls;
      span.textContent = s.text;
    }
  });
  if (docs) dom.appendChild(document.createElement('p')).textContent = docs;
  return dom;
}

const quickInfo = async (view: EditorView, pos: number) => {
  const r = await requestTs(view, 'quickinfo', pos);
  if (!r || !('info' in r) || !r.info?.text) return null;
  const py = isPyFile(view.state.facet(formatTarget)?.path ?? '');
  const dom = await hoverCard(r.info.text, r.info.docs, py ? 'py' : 'ts');
  const w = view.state.wordAt(pos);
  return { pos: w?.from ?? pos, end: w?.to ?? pos, create: () => ({ dom }) };
};

// tsserver kinds as CodeMirror's completion icon types.
const KIND_TYPES: Record<string, string> = {
  method: 'method',
  function: 'function',
  'local function': 'function',
  property: 'property',
  getter: 'property',
  setter: 'property',
  var: 'variable',
  let: 'variable',
  'local var': 'variable',
  parameter: 'variable',
  const: 'constant',
  class: 'class',
  interface: 'interface',
  type: 'type',
  enum: 'enum',
  'enum member': 'enum',
  module: 'namespace',
  keyword: 'keyword',
};

const details = async (view: EditorView, pos: number, c: TsCompletion, text?: string) => {
  const r = await requestTs(view, 'completionDetails', pos, { name: c.name, source: c.source, data: c.data }, text);
  return r && 'details' in r ? r.details : null;
};

// Inserts the entry; an auto-import then adds its import when the text is unchanged since.
const applyCompletion =
  (c: TsCompletion, pos: number) => (view: EditorView, completion: Completion, from: number, to: number) => {
    const insert = c.insert ?? c.name;
    const before = view.state.doc;
    if (c.snippet) applySnippet(view, insert, from, to, completion);
    else
      view.dispatch({
        changes: { from, to, insert },
        selection: { anchor: from + insert.length },
        userEvent: 'input.complete',
      });
    if (!c.action) return;
    const after = view.state.doc;
    const end = to + after.length - before.length;
    const typed = ChangeSet.of({ from, to, insert: after.sliceString(from, end) }, before.length);
    void details(view, pos, c, before.toString()).then((d) => {
      if (d?.edits.length && view.state.doc === after)
        view.dispatch({ changes: ChangeSet.of(d.edits, before.length).map(typed), userEvent: 'input.complete' });
    });
  };

// Asks after a '.', inside an identifier, or on Ctrl+Space; typing more of the identifier filters the same list. A Python
// file without a language server gets the buffer's words instead.
async function tsCompletions(ctx: CompletionContext): Promise<CompletionResult | null> {
  const view = ctx.view;
  const py = isPyFile(ctx.state.facet(formatTarget)?.path ?? '');
  const from = ctx.matchBefore(/[\w$]*/)?.from ?? ctx.pos;
  if (!view || (!ctx.explicit && from === ctx.pos && ctx.state.sliceDoc(from - 1, from) !== '.')) return null;
  const pos = ctx.pos;
  const r = await requestTs(view, 'completions', pos);
  if (ctx.aborted) return null;
  if (py && r && 'error' in r) return wordBasedSuggestions.get() ? wordSource(ctx) : null;
  if (!r || !('completions' in r)) return null;
  return {
    from,
    validFor: /^[\w$]*$/,
    options: r.completions.map((c) => ({
      label: c.name,
      type: KIND_TYPES[c.kind] ?? 'text',
      detail: c.module,
      boost: -Math.min(99, Number.parseInt(c.sort, 10) || 0),
      apply: applyCompletion(c, pos),
      info: async () => {
        const d = await details(view, pos, c);
        return d ? hoverCard(d.text, d.docs, py ? 'py' : 'ts') : null;
      },
    })),
  };
}

const requestLint = (view: EditorView, text: string) => {
  const target = view.state.facet(formatTarget);
  return target ? requestLintText(target, text) : Promise.resolve(null);
};

// The linter's safe fixes (Biome or ESLint) of each view's last lint, offered at the end of its Quick Fix list, and
// that lint's diagnostics for the per-rule actions.
const lintFixes = new WeakMap<EditorView, TsFix>();
const lintFound = new WeakMap<EditorView, LintDiagnostic[]>();

// Applies a rule's fix or disable comment as one undo step: the span between the texts' common start and end.
async function applyLintRule(view: EditorView, action: 'fix' | 'disable', d: LintDiagnostic) {
  const doc = view.state.doc;
  const target = view.state.facet(formatTarget);
  const r = target ? await requestLintRule(target, doc.toString(), action, d) : null;
  if (!r) return;
  if ('error' in r) return void toast(r.error, { tone: 'err' });
  if (view.state.doc !== doc) return;
  const text = doc.toString();
  const next = r.fixed;
  let from = 0;
  while (from < text.length && text[from] === next[from]) from++;
  let back = 0;
  while (back < text.length - from && back < next.length - from && text.at(-1 - back) === next.at(-1 - back)) back++;
  view.dispatch({
    changes: { from, to: text.length - back, insert: next.slice(from, next.length - back) },
    selection: r.caret === undefined ? undefined : { anchor: r.caret },
    scrollIntoView: true,
    userEvent: 'input.quickFix',
    annotations: isolateHistory.of('full'),
  });
  view.focus();
}

// Fix this, Disable for this line and Show documentation for each lint diagnostic at pos, like the ESLint extension.
function lintActions(view: EditorView, pos: number) {
  const doc = view.state.doc;
  const at = (lintFound.get(view) ?? []).filter(
    (d) => offsetOf(doc, d.line, d.col) <= pos && pos <= offsetOf(doc, d.endLine, d.endCol),
  );
  return at.flatMap((d) => {
    const name = d.tool ? d.rule : (d.rule.split('/').at(-1) ?? d.rule);
    return [
      ...(d.fixable ? [{ label: `Fix this ${name} problem`, run: () => void applyLintRule(view, 'fix', d) }] : []),
      { label: `Disable ${name} for this line`, run: () => void applyLintRule(view, 'disable', d) },
      ...(d.url ? [{ label: `Show documentation for ${name}`, run: () => void window.open(d.url, '_blank') }] : []),
    ];
  });
}

function lintFix(view: EditorView, doc: Text, fixed: string, tool: string): TsFix {
  const last = doc.line(doc.lines);
  const path = view.state.facet(formatTarget)?.path ?? '';
  const edit = { line: 1, col: 1, endLine: doc.lines, endCol: last.length + 1, insert: fixed };
  return { description: `Fix all ${tool} safe fixes`, files: [{ path, edits: [edit] }] };
}

const diagnostics = linter(
  async (view) => {
    const doc = view.state.doc;
    const path = view.state.facet(formatTarget)?.path ?? '';
    const [r, lint] = await Promise.all([requestTs(view, 'diagnostics'), requestLint(view, doc.toString())]);
    const quickFix = [{ name: 'Quick Fix...', apply: (v: EditorView, from: number) => void openFixes(v, from) }];
    const lintReply = lint && 'diagnostics' in lint ? lint : null;
    const problems: Problem[] = [
      ...(r && 'diagnostics' in r ? r.diagnostics : []).map((d) => ({ ...d, path, source: diagSource(d) })),
      ...lintProblems(path, lintReply),
    ];
    if (lintReply?.fixed)
      lintFixes.set(
        view,
        lintFix(view, doc, lintReply.fixed, lintReply.diagnostics[0]?.tool === 'eslint' ? 'ESLint' : 'Biome'),
      );
    else lintFixes.delete(view);
    lintFound.set(
      view,
      (lintReply?.diagnostics ?? []).filter((d) => d.rule !== 'invalid-syntax' && d.rule !== 'parse-error'),
    );
    setFileProblems(path, problems);
    const count = (s: string) => problems.filter((d) => d.severity === s).length;
    tsProblems.set({ view, errors: count('error'), warnings: count('warning') });
    return problems.map(
      (d): Diagnostic => ({
        from: offsetOf(doc, d.line, d.col),
        to: offsetOf(doc, d.endLine, d.endCol),
        severity: d.severity,
        message: d.message,
        source: d.source,
        actions: quickFix,
      }),
    );
  },
  { delay: 750 },
);

// The mounted TypeScript file views, so a rename reaches the other group's view too.
export const tsViews = new Set<EditorView>();

const track = ViewPlugin.define((view) => {
  tsViews.add(view);
  return { destroy: () => untrack(view) };
});

function untrack(view: EditorView) {
  tsViews.delete(view);
  if (tsRename.get()?.view === view) tsRename.set(null);
  if (tsFixes.get()?.view === view) tsFixes.set(null);
  if (tsProblems.get()?.view === view) tsProblems.set(null);
  if (tsReferences.get()?.view === view) tsReferences.set(null);
  if (tsCalls.get()?.view === view) tsCalls.set(null);
}

// The refactors tsserver offers for the main selection, or for the caret when nothing is selected.
async function refactorsAt(view: EditorView) {
  const { from, to } = view.state.selection.main;
  const target = view.state.facet(formatTarget);
  const r = target ? await requestTsText(target, 'refactors', view.state.doc.toString(), { pos: from, end: to }) : null;
  return { from, to, refactors: r && 'refactors' in r ? r.refactors : [] };
}

async function openFixes(view: EditorView, pos: number) {
  const [r, ref] = await Promise.all([requestTs(view, 'codeFixes', pos), refactorsAt(view)]);
  const lintFixAll = lintFixes.get(view);
  const fixes = [...(r && 'fixes' in r ? r.fixes : []), ...(lintFixAll ? [lintFixAll] : [])];
  const actions = lintActions(view, pos);
  if (fixes.length || actions.length || ref.refactors.length)
    tsFixes.set({ view, title: 'Quick Fix', pos, fixes, actions, ...ref });
  else if (r) toast('error' in r ? r.error : 'No code actions available');
}

async function openRefactors(view: EditorView) {
  const ref = await refactorsAt(view);
  if (ref.refactors.length) tsFixes.set({ view, title: 'Refactor', pos: ref.from, fixes: [], ...ref });
  else toast('No refactorings available');
}

const refactorCmd: Command = (view) => {
  void openRefactors(view);
  return true;
};

const quickFixCmd: Command = (view) => {
  void openFixes(view, view.state.selection.main.head);
  return true;
};

// Applies tsserver's import edits to this file as one undo step, unless the text changed while it was asked.
async function organizeImports(view: EditorView) {
  const doc = view.state.doc;
  const r = await requestTs(view, 'organizeImports');
  if (!r || !('edits' in r)) return r && 'error' in r && toast(r.error, { tone: 'err' });
  const path = view.state.facet(formatTarget)?.path;
  const mine = r.edits.find((f) => f.path === path);
  if (mine?.edits.length && view.state.doc === doc)
    view.dispatch({ changes: changesOf(doc, mine), userEvent: 'input.organizeImports' });
}

const organizeImportsCmd: Command = (view) => {
  void organizeImports(view);
  return true;
};

// Applies tsserver's combined fixes (every fix it offers in the file when fixIds is empty) as one undo step.
async function fixAll(view: EditorView, fixIds: string[], label: string) {
  const doc = view.state.doc;
  const r = await requestTs(view, 'fixAll', undefined, undefined, undefined, fixIds.join(',') || undefined);
  if (!r || !('edits' in r)) return r && 'error' in r && toast(r.error, { tone: 'err' });
  const path = view.state.facet(formatTarget)?.path;
  const mine = r.edits.find((f) => f.path === path);
  if (!mine?.edits.length) toast(`${label}: nothing to fix`);
  else if (view.state.doc === doc)
    view.dispatch({ changes: changesOf(doc, mine), userEvent: 'input.fixAll', annotations: isolateHistory.of('full') });
}

const fixAllCommand = (id: string, label: string, fixIds: string[]): EditorCommand => ({
  id: `editor:${id}`,
  label: `TypeScript: ${label}`,
  key: '',
  run: (view) => {
    void fixAll(view, fixIds, label);
    return true;
  },
});
// Restarts the file's language server, then asks the open views for their problems again.
async function restartServer(view: EditorView) {
  const r = await requestTs(view, 'restart');
  if (!r) return;
  for (const v of tsViews) forceLinting(v);
}

async function goToSourceDefinition(view: EditorView, pos: number) {
  const r = await requestTs(view, 'sourceDefinition', pos);
  if (r && 'spans' in r && r.spans.length) openSpan(view, r.spans[0]);
  else if (r) toast(`No source definition found for '${wordAt(view, pos)}'`);
}

async function findFileReferences(view: EditorView) {
  const r = await requestTs(view, 'fileReferences');
  const path = view.state.facet(formatTarget)?.path ?? '';
  if (r && 'spans' in r) tsReferences.set({ view, name: path.slice(path.lastIndexOf('/') + 1), spans: r.spans });
}

// Opens path and lists its imports once its editor is mounted, for the Explorer's context menu.
export function fileReferencesOf(path: string) {
  setUi({ openFile: path, follow: false });
  const started = Date.now();
  const look = () => {
    const view = [...tsViews].find((v) => v.state.facet(formatTarget)?.path === path);
    if (view) void findFileReferences(view);
    else if (Date.now() - started < 5000) setTimeout(look, 100);
  };
  look();
}

const tsCommand = (id: string, label: string, run: (view: EditorView) => Promise<void>): EditorCommand => ({
  id: `editor:${id}`,
  label,
  key: '',
  run: (view) => {
    void run(view);
    return true;
  },
});
const SERVER_COMMANDS = [
  tsCommand('restartTsServer', 'TypeScript: Restart TS Server', restartServer),
  tsCommand('sourceDefinition', 'TypeScript: Go to Source Definition', (v) =>
    goToSourceDefinition(v, v.state.selection.main.head),
  ),
  tsCommand('fileReferences', 'TypeScript: Find File References', findFileReferences),
];
const PY_SERVER_COMMANDS = [tsCommand('restartPyServer', 'Python: Restart Language Server', restartServer)];

const FIX_ALL_COMMANDS = [
  fixAllCommand('addMissingImports', 'Add All Missing Imports', ['fixMissingImport']),
  fixAllCommand('removeUnused', 'Remove Unused Declarations', ['unusedIdentifier_delete']),
  fixAllCommand('fixAll', 'Fix All', []),
];

// F2 opens the rename input on the symbol at the caret.
const renameCmd: Command = (view) => {
  const w = view.state.wordAt(view.state.selection.main.head);
  if (w) tsRename.set({ view, from: w.from, name: view.state.sliceDoc(w.from, w.to) });
  return true;
};

// Signature help as you type '(' or ',' inside a call, or on Shift+Cmd+Space.
const signatures = signatureHelp(async (view, pos) => {
  const r = await requestTs(view, 'signatureHelp', pos);
  return r && 'signature' in r ? r.signature : null;
});

// Linked tag names in JSX: tsserver's opening and closing tag name at the caret.
export const tsLinkedRanges = async (view: EditorView, pos: number) => {
  const r = await requestTs(view, 'linkedEditing', pos);
  return r && 'ranges' in r ? r.ranges : [];
};

// Parameter names and inferred types drawn inline; hold shows them only while Ctrl+Option is down.
export const tsInlayHints = (path: string, hold: boolean) =>
  isTsFile(path) || isPyFile(path)
    ? inlayHints(async (view, from, to) => {
        const target = view.state.facet(formatTarget);
        const r = target
          ? await requestTsText(target, 'inlayHints', view.state.doc.toString(), { pos: from, end: to })
          : null;
        return r && 'hints' in r ? r.hints : null;
      }, hold)
    : [];

// "N references" and "N implementations" above the visible symbols of a TypeScript or JavaScript file; a click lists them.
export const tsCodeLens = (path: string, kinds: { references: boolean; implementations: boolean }) =>
  isTsFile(path) && (kinds.references || kinds.implementations)
    ? codeLens(
        {
          symbols: async (view) => {
            const r = await requestTs(view, 'navtree');
            return r && 'symbols' in r ? r.symbols : null;
          },
          spans: async (view, kind, pos) => {
            const r = await requestTs(view, kind === 'references' ? 'references' : 'implementation', pos);
            return r && 'spans' in r ? r.spans : null;
          },
          path: (view) => view.state.facet(formatTarget)?.path ?? '',
          open: (view, lens) => tsReferences.set({ view, name: lens.name, spans: lens.spans }),
        },
        kinds,
      )
    : [];

// Parameters, types, functions and readonly names coloured from the language server's semantic tokens.
export const tsSemanticTokens = (path: string) =>
  isTsFile(path) || isPyFile(path)
    ? semanticTokens(async (view, from, to) => {
        const target = view.state.facet(formatTarget);
        const r = target
          ? await requestTsText(target, 'semanticTokens', view.state.doc.toString(), { pos: from, end: to })
          : null;
        return r && 'semantic' in r ? r.semantic : null;
      })
    : [];

export const TS_KEYS = [
  { key: 'F12', run: definitionCmd, id: 'definition', label: 'Go to Definition' },
  { key: 'Shift-F12', run: peekReferencesCmd, id: 'references', label: 'Peek References' },
  { key: 'Shift-Alt-F12', run: referencesCmd, id: 'findAllReferences', label: 'Find All References' },
  { key: 'Alt-F12', run: peekCmd, id: 'peekDefinition', label: 'Peek Definition' },
  { key: 'Shift-Alt-h', run: callHierarchyCmd, id: 'callHierarchy', label: 'Show Call Hierarchy' },
  { key: 'Mod-F12', run: implementationsCmd, id: 'implementations', label: 'Go to Implementations' },
  { key: 'F2', run: renameCmd, id: 'rename', label: 'Rename Symbol' },
  { key: 'Mod-.', run: quickFixCmd, id: 'quickFix', label: 'Quick Fix...' },
  { key: 'Ctrl-Shift-r', run: refactorCmd, id: 'refactor', label: 'Refactor...' },
  { key: 'Shift-Alt-o', run: organizeImportsCmd, id: 'organizeImports', label: 'Organize Imports' },
  { key: 'Mod-Shift-Space', run: signatures.command, id: 'parameterHints', label: 'Trigger Parameter Hints' },
  { key: 'F8', run: nextProblemCmd, id: 'nextProblem', label: 'Go to Next Problem' },
  { key: 'Shift-F8', run: prevProblemCmd, id: 'prevProblem', label: 'Go to Previous Problem' },
];

// The keys pyright answers in Python files: definition, references, peek, call hierarchy, rename, parameter hints,
// problems, Quick Fix (ruff's fix all) and Organize Imports (ruff's import sorting).
const PY_IDS = new Set([
  'definition',
  'references',
  'findAllReferences',
  'peekDefinition',
  'callHierarchy',
  'organizeImports',
  'rename',
  'quickFix',
  'parameterHints',
  'nextProblem',
  'prevProblem',
]);
const PY_KEYS = TS_KEYS.filter((k) => PY_IDS.has(k.id));

// The language's keys with the Keyboard Shortcuts page's changes, rebound in mounted views when they change.
const tsKeys = new Compartment();
const tsKeymap = (path: string) => {
  const bindings = withOverrides(isPyFile(path) ? PY_KEYS : TS_KEYS, keyOverrides.get());
  return [keymap.of(bindings), altLetters(bindings)];
};
const rebindTsKeys = ViewPlugin.define((view) => {
  const off = keyOverrides.subscribe(() =>
    view.dispatch({ effects: tsKeys.reconfigure(tsKeymap(view.state.facet(formatTarget)?.path ?? '')) }),
  );
  return { destroy: off };
});

const commandOf = (b: (typeof TS_KEYS)[number]): EditorCommand => ({
  id: `editor:${b.id}`,
  label: `Editor: ${b.label}`,
  key: keyLabel(b.key),
  run: b.run,
});
const typeDefinitionCommand = {
  id: 'editor:typeDefinition',
  label: 'Editor: Go to Type Definition',
  key: '',
  run: typeDefinitionCmd,
};

const suggestCommand = {
  id: 'editor:suggest',
  label: 'Editor: Trigger Suggest',
  key: keyLabel('Ctrl-Space'),
  run: startCompletion,
};

export const TS_COMMANDS: EditorCommand[] = [
  ...TS_KEYS.map(commandOf),
  typeDefinitionCommand,
  suggestCommand,
  ...FIX_ALL_COMMANDS,
  ...SERVER_COMMANDS,
];
export const PY_COMMANDS: EditorCommand[] = [
  ...PY_KEYS.map(commandOf),
  typeDefinitionCommand,
  suggestCommand,
  ...PY_SERVER_COMMANDS,
];

const gotoOnClick = EditorView.domEventHandlers({
  mousedown(e, view) {
    if (!(e.metaKey || e.ctrlKey) || e.button !== 0) return false;
    const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
    if (pos == null) return false;
    e.preventDefault();
    void goToDefinition(view, pos);
    return true;
  },
});

// Hover, completions (as you type, Ctrl+Space), go to definition (F12, Cmd+click), references (Shift+F12), call
// hierarchy (Shift+Alt+H), quick fixes (Cmd+.), refactors (Ctrl+Shift+R), organize imports (Shift+Alt+O), signature
// help and diagnostics for a TypeScript or JavaScript file, answered by the repo's tsserver through POST /api/ts.
// Python files get hover, completions, signature help, definition, references, peek, call hierarchy, rename and
// diagnostics from the project's pyright, and organize imports from ruff.
export const tsFeatures = (path: string) => {
  const ts = isTsFile(path);
  if (!ts && !isPyFile(path)) return [];
  return [
    hoverTooltip(quickInfo),
    hoverKey(quickInfo),
    signatures.extension,
    highlights,
    peek,
    EditorView.editorAttributes.of({ class: 'cd-ts' }),
    autocompletion({ override: ts ? [tsCompletions, snippetSource, emmetSource] : [tsCompletions, snippetSource] }),
    diagnostics,
    lintGutter(),
    track,
    tsKeys.of(tsKeymap(path)),
    rebindTsKeys,
    gotoOnClick,
    ...(ts ? [pasteImports] : []),
  ];
};
