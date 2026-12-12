import { autocompletion, type CompletionContext, type CompletionResult, snippet } from '@codemirror/autocomplete';
import { indentUnit, syntaxTree } from '@codemirror/language';
import { EditorState, Facet, Prec } from '@codemirror/state';
import { type EditorView, keymap } from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';
import expand, { extract, type UserConfig } from 'emmet';
import { createStore } from '../../../ui/hooks/createStore';
import { addEditorCommands } from '../commands';
import { cmTemplate } from '../snippets/snippetBody';

export type EmmetSyntax = 'html' | 'jsx' | 'css';
export type Expansion = { from: number; to: number; abbr: string; template: string; preview: string };

// The file kind Emmet works in, from the path: HTML, JSX/TSX or a stylesheet; null turns it off.
export function emmetKind(path: string): EmmetSyntax | null {
  if (/\.(html?|xhtml|vue|svelte)$/i.test(path)) return 'html';
  if (/\.[jt]sx$/i.test(path)) return 'jsx';
  if (/\.(css|scss|less)$/i.test(path)) return 'css';
  return null;
}

const emmetFile = Facet.define<EmmetSyntax, EmmetSyntax | null>({ combine: (v) => v[0] ?? null });

const QUIET = new Set([
  'Comment',
  'LineComment',
  'BlockComment',
  'String',
  'StringLiteral',
  'TemplateString',
  'AttributeValue',
  'JSXAttributeValue',
  'OpenTag',
  'CloseTag',
  'SelfClosingTag',
  'JSXOpenTag',
  'JSXCloseTag',
  'JSXSelfClosingTag',
  'JSXFragmentTag',
  'JSXEscape',
]);

type Place = { syntax: EmmetSyntax; code?: boolean };

// The node that decides the place, by name: markup text, a style sheet (a rule block below it), or JSX code.
const DECIDES: Record<string, (kind: EmmetSyntax, block: boolean) => Place | null> = {
  StyleSheet: (_, block) => (block ? { syntax: 'css' } : null),
  JSXText: () => ({ syntax: 'jsx' }),
  JSXElement: () => ({ syntax: 'jsx' }),
  JSXFragment: () => ({ syntax: 'jsx' }),
  Script: (kind) => (kind === 'jsx' ? { syntax: 'jsx', code: true } : null),
  Text: (kind) => (kind === 'html' ? { syntax: 'html' } : null),
  Element: (kind) => (kind === 'html' ? { syntax: 'html' } : null),
  Document: (kind) => (kind === 'html' ? { syntax: 'html' } : null),
};

// Where pos sits for Emmet: markup text, a CSS rule block, JS code in a JSX file, or null in strings, comments,
// tags and anywhere else.
export function emmetPlace(state: EditorState, pos: number, kind: EmmetSyntax): Place | null {
  let block = false;
  for (let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, -1); node; node = node.parent) {
    if (QUIET.has(node.name)) return null;
    block ||= node.name === 'Block';
    const decide = DECIDES[node.name];
    if (decide) return decide(kind, block);
  }
  return null;
}

const TAGS = new Set(
  'a abbr address article aside audio b blockquote body br button canvas caption code col dd details dialog div dl dt em fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 head header hr html i iframe img input label legend li link main mark meta nav ol optgroup option output p picture pre progress q section select small source span strong style sub summary sup table tbody td template textarea tfoot th thead time title tr u ul video'.split(
    ' ',
  ),
);
// Before an abbreviation in JSX code: the start of an expression that can hold an element.
const JSX_LEAD = /(^|[(?:,[{]|=>|&&|\|\||\breturn)$/;

function config(syntax: EmmetSyntax, field: boolean, text?: string[]): UserConfig {
  return {
    syntax,
    type: syntax === 'css' ? 'stylesheet' : 'markup',
    text,
    options: {
      'output.indent': '\t',
      'output.baseIndent': '',
      'jsx.enabled': syntax === 'jsx',
      'output.field': (i, p) => (field ? (p ? `\${${i}:${p}}` : `\${${i}}`) : p),
      'output.text': (t) => (field ? t.replace(/[$}\\]/g, '\\$&') : t),
    },
  };
}

// The abbreviation expanded as a CodeMirror snippet template and as plain text, or null when Emmet does not know it.
export function expandAbbr(abbr: string, syntax: EmmetSyntax, text?: string[]) {
  try {
    const preview = expand(abbr, config(syntax, false, text));
    if (!preview || (syntax === 'css' && preview === `${abbr}: ;`)) return null;
    return { template: cmTemplate(expand(abbr, config(syntax, true, text))), preview };
  } catch {
    return null;
  }
}

// The abbreviation ending at pos (the caret) and its expansion, or null where Emmet is off or finds nothing.
export function emmetAt(state: EditorState, pos: number): Expansion | null {
  const kind = state.facet(emmetFile);
  const place = kind && emmetPlace(state, pos, kind);
  if (!place) return null;
  const line = state.doc.lineAt(pos);
  const before = line.text.slice(0, pos - line.from);
  const found = extract(before, before.length, { type: place.syntax === 'css' ? 'stylesheet' : 'markup' });
  if (!found?.abbreviation) return null;
  const abbr = found.abbreviation;
  if (place.syntax !== 'css') {
    if (!/^[a-zA-Z.#[(!]/.test(abbr)) return null;
    if (/^[a-z][\w-]*$/i.test(abbr) && !TAGS.has(abbr.toLowerCase())) return null;
    if (place.code && !JSX_LEAD.test(before.slice(0, found.start).trimEnd())) return null;
  } else if (!/^(?!--)[a-z-]/i.test(abbr)) return null;
  const out = expandAbbr(abbr, place.syntax);
  return out && { from: line.from + found.start, to: pos, abbr, ...out };
}

const insert = (view: EditorView, e: Expansion) => snippet(e.template)(view, { label: e.abbr }, e.from, e.to);

// Tab after an abbreviation: expands it with its tab stops; anything else falls through to indenting.
export function expandEmmet(view: EditorView): boolean {
  const sel = view.state.selection;
  if (sel.ranges.length > 1 || !sel.main.empty) return false;
  const e = emmetAt(view.state, sel.main.head);
  if (!e) return false;
  insert(view, e);
  return true;
}

// The "Emmet Abbreviation" suggestion with the expansion as its preview.
export function emmetSource(ctx: CompletionContext): CompletionResult | null {
  const e = emmetAt(ctx.state, ctx.pos);
  if (!e) return null;
  return {
    from: e.from,
    filter: false,
    options: [
      {
        label: e.abbr,
        detail: 'Emmet Abbreviation',
        type: 'emmet',
        boost: -2,
        info: () => {
          const pre = document.createElement('pre');
          pre.className = 'cm-emmet-preview';
          pre.textContent = e.preview.replace(/\t/g, ctx.state.facet(indentUnit));
          return pre;
        },
        apply: (view: EditorView) => insert(view, e),
      },
    ],
  };
}

// The selection's lines with their shared indent removed (the caret's line when empty), and the range they cover.
export function wrapRange(state: EditorState) {
  const { from, to } = state.selection.main;
  const first = state.doc.lineAt(from);
  const last = state.doc.lineAt(to);
  const span = from === to ? { from: first.from, to: first.to } : { from, to };
  const lines = state.sliceDoc(span.from, span.to).split('\n');
  const lead = Math.min(...lines.filter((l) => l.trim()).map((l) => /^\s*/.exec(l)?.[0].length ?? 0));
  const text = lines.map((l) => l.slice(Number.isFinite(lead) ? lead : 0).trimEnd());
  const start = span.from + (/^\s*/.exec(state.sliceDoc(span.from, from === to ? first.to : last.to))?.[0].length ?? 0);
  return { from: start, to: span.to, text };
}

// Emmet: Wrap with Abbreviation: the selection becomes the abbreviation's content; false when it does not expand.
export function wrapWithAbbreviation(view: EditorView, abbr: string): boolean {
  const kind = view.state.facet(emmetFile);
  if (!kind) return false;
  const range = wrapRange(view.state);
  const out = expandAbbr(abbr.trim(), kind === 'css' ? 'html' : kind, range.text);
  if (!out) return false;
  snippet(out.template)(view, { label: abbr }, range.from, range.to);
  return true;
}

export const emmetWrapView = createStore<EditorView | null>(null);

addEditorCommands([
  { id: 'editor:emmetExpand', label: 'Emmet: Expand Abbreviation', key: '', run: expandEmmet },
  {
    id: 'editor:emmetWrap',
    label: 'Emmet: Wrap with Abbreviation',
    key: '',
    run: (view) => {
      if (!view.state.facet(emmetFile)) return false;
      emmetWrapView.set(view);
      return true;
    },
  },
]);

// Emmet in an HTML, JSX/TSX or CSS file: Tab expands, the suggestion list previews. TS files add emmetSource to
// their own completion override (tsClient.ts).
export const emmet = (path: string) => {
  const kind = emmetKind(path);
  return kind
    ? [
        emmetFile.of(kind),
        Prec.high(keymap.of([{ key: 'Tab', run: expandEmmet }])),
        EditorState.languageData.of(() => [{ autocomplete: emmetSource }]),
        autocompletion(),
      ]
    : [];
};
