import { ChangeSet, type Text } from '@codemirror/state';
import { EditorView, hoverTooltip, keymap, ViewPlugin, type Command } from '@codemirror/view';
import {
  autocompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
  startCompletion,
} from '@codemirror/autocomplete';
import { type Diagnostic, linter, lintGutter } from '@codemirror/lint';
import type {
  LintReply,
  TsCompletion,
  TsCompletionEntry,
  TsFileEdits,
  TsFix,
  TsOp,
  TsReply,
  TsSpan,
} from '../../../../../shared/protocol';
import { api, getState, setUi } from '../../../app/store';
import { apiUrl } from '../../../app/api';
import { toast } from '../../../ui';
import { highlightLines, parserFor } from '../../../ui/code/codeHighlight';
import { createStore } from '../../../ui/hooks/createStore';
import { formatTarget } from '../format';
import { keyLabel, tsProblems, type EditorCommand } from '../commands';
import { altLetters } from '../keymap';
import { buffersOf } from '../buffers';
import { recordNav } from '../nav/navHistory';
import { signatureHelp } from './signatureHelp';
import { symbolHighlights } from './symbolHighlights';
import { peekDefinition, peekLines, setPeekDefinition } from './peekDefinition';
import { readText } from '../../fileApi';
import { nextProblemCmd, prevProblemCmd, setFileProblems, type Problem } from '../problems/problemStore';

export const isTsFile = (path: string) => /\.[cm]?[jt]sx?$/.test(path);

// The references panel under the editor: the spans of the symbol at the caret, or null when closed.
export const tsReferences = createStore<{ view: EditorView; name: string; spans: TsSpan[] } | null>(null);
// The open rename input: the symbol's start and its current name.
export const tsRename = createStore<{ view: EditorView; from: number; name: string } | null>(null);

// The Quick Fix picker: the fixes tsserver offers at pos.
export const tsFixes = createStore<{ view: EditorView; pos: number; fixes: TsFix[] } | null>(null);

// The offset of a 1-based line and column, clamped to the document.
export function offsetOf(doc: Text, line: number, col: number) {
  const l = doc.line(Math.min(Math.max(line, 1), doc.lines));
  return Math.min(l.from + Math.max(col, 1) - 1, l.to);
}

export const changesOf = (doc: Text, f: TsFileEdits) =>
  ChangeSet.of(
    f.edits.map((e) => ({
      from: offsetOf(doc, e.line, e.col),
      to: offsetOf(doc, e.endLine, e.endCol),
      insert: e.insert,
    })),
    doc.length,
  );

// The unsaved text of the other TS files read through the same chat, so cross-file answers match it.
const otherBuffers = (path: string, chat?: string) =>
  buffersOf(getState().session.id)
    .filter((b) => b.path !== path && b.from === chat && isTsFile(b.path))
    .map((b) => ({ path: b.path, text: b.text }));

export async function requestTs(
  view: EditorView,
  op: TsOp,
  pos?: number,
  entry?: TsCompletionEntry,
  text = view.state.doc.toString(),
  name?: string,
): Promise<TsReply | null> {
  const target = view.state.facet(formatTarget);
  if (!target || !isTsFile(target.path)) return null;
  const url = target.chat ? apiUrl(`/api/ts?chat=${encodeURIComponent(target.chat)}`) : api('/api/ts');
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        path: target.path,
        text,
        op,
        pos,
        entry,
        name,
        others: otherBuffers(target.path, target.chat),
      }),
    });
    return r.ok ? ((await r.json()) as TsReply) : null;
  } catch {
    return null;
  }
}

// Moves the caret to a span in this file, or opens the other file at its line.
export function openSpan(view: EditorView, span: TsSpan) {
  if (span.path === view.state.facet(formatTarget)?.path) {
    recordNav();
    const pos = offsetOf(view.state.doc, span.line, span.col);
    view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
    view.focus();
  } else if (span.path.startsWith('../') || span.path.startsWith('/')) toast(`${span.path} is outside the project`);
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

async function peekAt(view: EditorView, pos: number) {
  const r = await requestTs(view, 'definition', pos);
  const span = r && 'spans' in r ? r.spans[0] : undefined;
  if (!span) {
    if (r) toast(`No definition found for '${wordAt(view, pos)}'`);
    return;
  }
  const here = span.path === view.state.facet(formatTarget)?.path;
  const text = here ? view.state.doc.toString() : await readText(span.path).catch(() => null);
  if (text === null) return toast(`Cannot read ${span.path}`);
  view.dispatch({ effects: setPeekDefinition.of({ at: pos, span, lines: peekLines(text, span.line) }) });
}

const peek = peekDefinition(openSpan);

const peekCmd: Command = (view) => {
  void peekAt(view, view.state.selection.main.head);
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
async function hoverCard(text: string, docs: string) {
  const dom = document.createElement('div');
  dom.className = 'cd-ts-hover';
  const code = dom.appendChild(document.createElement('pre'));
  const parser = await parserFor('hover.ts');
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

const hover = hoverTooltip(async (view, pos) => {
  const r = await requestTs(view, 'quickinfo', pos);
  if (!r || !('info' in r) || !r.info?.text) return null;
  const dom = await hoverCard(r.info.text, r.info.docs);
  const w = view.state.wordAt(pos);
  return { pos: w?.from ?? pos, end: w?.to ?? pos, create: () => ({ dom }) };
});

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
  (c: TsCompletion, pos: number) => (view: EditorView, _: Completion, from: number, to: number) => {
    const insert = c.insert ?? c.name;
    const before = view.state.doc;
    const typed = ChangeSet.of({ from, to, insert }, before.length);
    view.dispatch({ changes: typed, selection: { anchor: from + insert.length }, userEvent: 'input.complete' });
    if (!c.action) return;
    const after = view.state.doc;
    void details(view, pos, c, before.toString()).then((d) => {
      if (d?.edits.length && view.state.doc === after)
        view.dispatch({ changes: ChangeSet.of(d.edits, before.length).map(typed), userEvent: 'input.complete' });
    });
  };

// Asks after a '.', inside an identifier, or on Ctrl+Space; typing more of the identifier filters the same list.
async function tsCompletions(ctx: CompletionContext): Promise<CompletionResult | null> {
  const view = ctx.view;
  const from = ctx.matchBefore(/[\w$]*/)?.from ?? ctx.pos;
  if (!view || (!ctx.explicit && from === ctx.pos && ctx.state.sliceDoc(from - 1, from) !== '.')) return null;
  const pos = ctx.pos;
  const r = await requestTs(view, 'completions', pos);
  if (ctx.aborted || !r || !('completions' in r)) return null;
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
        return d ? hoverCard(d.text, d.docs) : null;
      },
    })),
  };
}

// The project's Biome diagnostics and safe fixes for the text, or null when the server is unreachable.
async function requestLint(view: EditorView, text: string): Promise<LintReply | null> {
  const target = view.state.facet(formatTarget);
  if (!target) return null;
  const url = target.chat ? apiUrl(`/api/lint?chat=${encodeURIComponent(target.chat)}`) : api('/api/lint');
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: target.path, text }),
    });
    return r.ok ? ((await r.json()) as LintReply) : null;
  } catch {
    return null;
  }
}

// The Biome safe fixes of each view's last lint, offered at the end of its Quick Fix list.
const biomeFixes = new WeakMap<EditorView, TsFix>();

function biomeFix(view: EditorView, doc: Text, fixed: string): TsFix {
  const last = doc.line(doc.lines);
  const path = view.state.facet(formatTarget)?.path ?? '';
  const edit = { line: 1, col: 1, endLine: doc.lines, endCol: last.length + 1, insert: fixed };
  return { description: 'Fix all Biome safe fixes', files: [{ path, edits: [edit] }] };
}

const diagnostics = linter(
  async (view) => {
    const doc = view.state.doc;
    const path = view.state.facet(formatTarget)?.path ?? '';
    const [r, lint] = await Promise.all([requestTs(view, 'diagnostics'), requestLint(view, doc.toString())]);
    const quickFix = [{ name: 'Quick Fix...', apply: (v: EditorView, from: number) => void openFixes(v, from) }];
    const biome = lint && 'diagnostics' in lint ? lint : null;
    const problems: Problem[] = [
      ...(r && 'diagnostics' in r ? r.diagnostics : []).map((d) => ({ ...d, path, source: `ts(${d.code})` })),
      ...(biome?.diagnostics ?? []).map((d) => ({ ...d, path, source: `biome ${d.rule}` })),
    ];
    if (biome?.fixed) biomeFixes.set(view, biomeFix(view, doc, biome.fixed));
    else biomeFixes.delete(view);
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
}

async function openFixes(view: EditorView, pos: number) {
  const r = await requestTs(view, 'codeFixes', pos);
  const biome = biomeFixes.get(view);
  const fixes = [...(r && 'fixes' in r ? r.fixes : []), ...(biome ? [biome] : [])];
  if (fixes.length) tsFixes.set({ view, pos, fixes });
  else if (r) toast('error' in r ? r.error : 'No code actions available');
}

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

const TS_KEYS = [
  { key: 'F12', run: definitionCmd, id: 'definition', label: 'Go to Definition' },
  { key: 'Shift-F12', run: referencesCmd, id: 'references', label: 'Go to References' },
  { key: 'Alt-F12', run: peekCmd, id: 'peekDefinition', label: 'Peek Definition' },
  { key: 'Mod-F12', run: implementationsCmd, id: 'implementations', label: 'Go to Implementations' },
  { key: 'F2', run: renameCmd, id: 'rename', label: 'Rename Symbol' },
  { key: 'Mod-.', run: quickFixCmd, id: 'quickFix', label: 'Quick Fix...' },
  { key: 'Shift-Alt-o', run: organizeImportsCmd, id: 'organizeImports', label: 'Organize Imports' },
  { key: 'Mod-Shift-Space', run: signatures.command, id: 'parameterHints', label: 'Trigger Parameter Hints' },
  { key: 'F8', run: nextProblemCmd, id: 'nextProblem', label: 'Go to Next Problem' },
  { key: 'Shift-F8', run: prevProblemCmd, id: 'prevProblem', label: 'Go to Previous Problem' },
];

export const TS_COMMANDS: EditorCommand[] = [
  ...TS_KEYS.map((b) => ({ id: `editor:${b.id}`, label: `Editor: ${b.label}`, key: keyLabel(b.key), run: b.run })),
  { id: 'editor:typeDefinition', label: 'Editor: Go to Type Definition', key: '', run: typeDefinitionCmd },
  { id: 'editor:suggest', label: 'Editor: Trigger Suggest', key: keyLabel('Ctrl-Space'), run: startCompletion },
];

// Hover, completions (as you type, Ctrl+Space), go to definition (F12, Cmd+click), references (Shift+F12), quick
// fixes (Cmd+.), organize imports (Shift+Alt+O), signature help and diagnostics for a TypeScript or JavaScript
// file, answered by the repo's tsserver through POST /api/ts.
export const tsFeatures = (path: string) =>
  isTsFile(path)
    ? [
        hover,
        signatures.extension,
        highlights,
        peek,
        EditorView.editorAttributes.of({ class: 'cd-ts' }),
        autocompletion({ override: [tsCompletions] }),
        diagnostics,
        lintGutter(),
        track,
        keymap.of(TS_KEYS),
        altLetters(TS_KEYS),
        EditorView.domEventHandlers({
          mousedown(e, view) {
            if (!(e.metaKey || e.ctrlKey) || e.button !== 0) return false;
            const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
            if (pos == null) return false;
            e.preventDefault();
            void goToDefinition(view, pos);
            return true;
          },
        }),
      ]
    : [];
