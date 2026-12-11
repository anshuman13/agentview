import type { Text } from '@codemirror/state';
import { EditorView, hoverTooltip, keymap, ViewPlugin, type Command } from '@codemirror/view';
import { type Diagnostic, linter, lintGutter, nextDiagnostic, openLintPanel } from '@codemirror/lint';
import type { TsOp, TsReply, TsSpan } from '../../../../shared/protocol';
import { api, setUi } from '../../app/store';
import { apiUrl } from '../../app/api';
import { toast } from '../../ui';
import { highlightLines, parserFor } from '../../ui/code/codeHighlight';
import { createStore } from '../../ui/hooks/createStore';
import { formatTarget } from './format';
import { keyLabel, tsProblems, type EditorCommand } from './commands';

export const isTsFile = (path: string) => /\.[cm]?[jt]sx?$/.test(path);

// The references panel under the editor: the spans of the symbol at the caret, or null when closed.
export const tsReferences = createStore<{ view: EditorView; name: string; spans: TsSpan[] } | null>(null);

// The offset of a 1-based line and column, clamped to the document.
export function offsetOf(doc: Text, line: number, col: number) {
  const l = doc.line(Math.min(Math.max(line, 1), doc.lines));
  return Math.min(l.from + Math.max(col, 1) - 1, l.to);
}

async function requestTs(view: EditorView, op: TsOp, pos?: number): Promise<TsReply | null> {
  const target = view.state.facet(formatTarget);
  if (!target || !isTsFile(target.path)) return null;
  const url = target.chat ? apiUrl(`/api/ts?chat=${encodeURIComponent(target.chat)}`) : api('/api/ts');
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: target.path, text: view.state.doc.toString(), op, pos }),
    });
    return r.ok ? ((await r.json()) as TsReply) : null;
  } catch {
    return null;
  }
}

// Moves the caret to a span in this file, or opens the other file at its line.
export function openSpan(view: EditorView, span: TsSpan) {
  if (span.path === view.state.facet(formatTarget)?.path) {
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

async function findReferences(view: EditorView, pos: number) {
  const r = await requestTs(view, 'references', pos);
  if (r && 'spans' in r) tsReferences.set({ view, name: wordAt(view, pos), spans: r.spans });
}

const definitionCmd: Command = (view) => {
  void goToDefinition(view, view.state.selection.main.head);
  return true;
};
const referencesCmd: Command = (view) => {
  void findReferences(view, view.state.selection.main.head);
  return true;
};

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

const diagnostics = linter(
  async (view) => {
    const r = await requestTs(view, 'diagnostics');
    if (!r || !('diagnostics' in r)) return [];
    const doc = view.state.doc;
    const list: Diagnostic[] = r.diagnostics.map((d) => ({
      from: offsetOf(doc, d.line, d.col),
      to: offsetOf(doc, d.endLine, d.endCol),
      severity: d.severity,
      message: d.message,
      source: `ts(${d.code})`,
    }));
    const count = (s: string) => list.filter((d) => d.severity === s).length;
    tsProblems.set({ view, errors: count('error'), warnings: count('warning') });
    return list;
  },
  { delay: 750 },
);

const clearOnDestroy = ViewPlugin.define((view) => ({
  destroy() {
    if (tsProblems.get()?.view === view) tsProblems.set(null);
    if (tsReferences.get()?.view === view) tsReferences.set(null);
  },
}));

const TS_KEYS = [
  { key: 'F12', run: definitionCmd, id: 'definition', label: 'Go to Definition' },
  { key: 'Shift-F12', run: referencesCmd, id: 'references', label: 'Go to References' },
  { key: 'F8', run: nextDiagnostic, id: 'nextProblem', label: 'Go to Next Problem' },
];

export const TS_COMMANDS: EditorCommand[] = [
  ...TS_KEYS.map((b) => ({ id: `editor:${b.id}`, label: `Editor: ${b.label}`, key: keyLabel(b.key), run: b.run })),
  { id: 'editor:problems', label: 'Editor: Show Problems', key: '', run: openLintPanel },
];

// Hover, go to definition (F12, Cmd+click), references (Shift+F12) and diagnostics for a TypeScript or JavaScript
// file, answered by the repo's tsserver through POST /api/ts.
export const tsFeatures = (path: string) =>
  isTsFile(path)
    ? [
        hover,
        diagnostics,
        lintGutter(),
        clearOnDestroy,
        keymap.of(TS_KEYS),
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
