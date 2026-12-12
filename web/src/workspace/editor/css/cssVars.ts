import type { CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import { EditorView, hoverTooltip, keymap } from '@codemirror/view';
import { CSS_FILE, type CssVarIndex, type CssVarSpan, parseCssVars } from '../../../../../shared/workspace/cssVars';
import { api } from '../../../app/store';
import { toast } from '../../../ui';
import { formatTarget } from '../save/format';
import { openSpan, tsReferences } from '../ts/tsClient';
import type { Problem } from '../problems/problemStore';

export const isCssFile = (path: string) => CSS_FILE.test(path);

let repo: Promise<CssVarIndex> | null = null;
let repoAt = 0;
const repoIndex = () => {
  if (!repo || Date.now() - repoAt > 5_000) {
    repoAt = Date.now();
    repo = fetch(api('/api/css-vars'))
      .then((r) => (r.ok ? r.json() : { defs: [], uses: [] }))
      .catch(() => ({ defs: [], uses: [] }));
  }
  return repo;
};

// The repo's index with this buffer's saved entries replaced by its current text.
async function indexFor(path: string, text: string): Promise<CssVarIndex> {
  const all = await repoIndex();
  const own = parseCssVars(path, text);
  return {
    defs: [...all.defs.filter((d) => d.path !== path), ...own.defs],
    uses: [...all.uses.filter((u) => u.path !== path), ...own.uses],
  };
}

const pathOf = (view: EditorView) => view.state.facet(formatTarget)?.path ?? '';
const indexOf = (view: EditorView) => indexFor(pathOf(view), view.state.doc.toString());

const nameAt = (view: EditorView, pos: number) => {
  const line = view.state.doc.lineAt(pos);
  for (const m of line.text.matchAll(/--[\w-]+/g)) {
    const from = line.from + (m.index ?? 0);
    if (pos >= from && pos <= from + m[0].length) return { name: m[0], from, to: from + m[0].length };
  }
  return null;
};

async function completions(context: CompletionContext): Promise<CompletionResult | null> {
  const typed = context.matchBefore(/var\(\s*--[\w-]*$/);
  if (!typed) return null;
  const from = typed.from + typed.text.indexOf('--');
  const index = await indexFor(pathOf(context.view as EditorView), context.state.doc.toString());
  const seen = new Map<string, CssVarIndex['defs'][number]>();
  for (const d of index.defs) if (!seen.has(d.name)) seen.set(d.name, d);
  return {
    from,
    options: [...seen.values()].map((d) => ({
      label: d.name,
      type: 'variable',
      detail: d.value || 'script',
      info: d.path,
    })),
    validFor: /^--[\w-]*$/,
  };
}

const show = (view: EditorView, name: string, spans: CssVarSpan[], none: string) => {
  if (!spans.length) toast(none);
  else if (spans.length === 1) openSpan(view, spans[0]);
  else tsReferences.set({ view, name, spans });
};

async function goToDefinition(view: EditorView, pos: number) {
  const at = nameAt(view, pos);
  if (!at) return;
  const defs = (await indexOf(view)).defs.filter((d) => d.name === at.name);
  show(view, at.name, defs, `No definition found for '${at.name}'`);
}

async function findUses(view: EditorView, pos: number) {
  const at = nameAt(view, pos);
  if (!at) return;
  const uses = (await indexOf(view)).uses.filter((u) => u.name === at.name);
  tsReferences.set({ view, name: at.name, spans: uses });
}

const isColor = (value: string) => typeof CSS !== 'undefined' && CSS.supports('color', value);

const hover = hoverTooltip(async (view, pos) => {
  const at = nameAt(view, pos);
  if (!at) return null;
  const defs = (await indexOf(view)).defs.filter((d) => d.name === at.name);
  if (!defs.length) return null;
  return {
    pos: at.from,
    end: at.to,
    create: () => {
      const dom = document.createElement('div');
      dom.className = 'cd-css-var-hover';
      for (const d of defs) {
        const row = dom.appendChild(document.createElement('div'));
        if (isColor(d.value)) {
          const sw = row.appendChild(document.createElement('span'));
          sw.className = 'cd-swatch';
          sw.style.setProperty('--swatch', d.value);
        }
        row.append(d.value ? `${d.selector}: ${d.value}` : 'set from script');
        const where = row.appendChild(document.createElement('span'));
        where.className = 'small';
        where.textContent = ` ${d.path}:${d.line}`;
      }
      return { dom };
    },
  };
});

// A var(--x) without a fallback that no CSS file or script in the repo defines.
export async function cssVarProblems(path: string, text: string): Promise<Problem[]> {
  if (!isCssFile(path)) return [];
  const index = await indexFor(path, text);
  const defined = new Set(index.defs.map((d) => d.name));
  return index.uses
    .filter((u) => u.path === path && !u.fallback && !defined.has(u.name))
    .map((u) => ({
      path,
      line: u.line,
      col: u.col,
      endLine: u.endLine,
      endCol: u.endCol,
      severity: 'warning',
      message: `Custom property '${u.name}' is not defined in any CSS file`,
      source: 'css',
    }));
}

const run = (fn: (view: EditorView, pos: number) => Promise<void>) => (view: EditorView) => {
  void fn(view, view.state.selection.main.head);
  return true;
};

// CSS, SCSS and Less buffers: var(-- completions, F12 and Cmd+click to the definitions, Shift+F12 to the uses, and
// hover with each definition's value, from the repo index at GET /api/css-vars.
export function cssVarFeatures(path: string) {
  if (!isCssFile(path)) return [];
  return [
    EditorState.languageData.of(() => [{ autocomplete: completions }]),
    hover,
    keymap.of([
      { key: 'F12', run: run(goToDefinition) },
      { key: 'Shift-F12', run: run(findUses) },
    ]),
    EditorView.domEventHandlers({
      mousedown(e, view) {
        if (!(e.metaKey || e.ctrlKey) || e.button !== 0) return false;
        const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
        if (pos == null || !nameAt(view, pos)) return false;
        e.preventDefault();
        void goToDefinition(view, pos);
        return true;
      },
    }),
  ];
}
