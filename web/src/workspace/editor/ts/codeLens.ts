import { type EditorState, StateEffect, StateField, type Text } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from '@codemirror/view';
import type { TsSpan, TsSymbol } from '../../../../../shared/protocol';

export type LensKind = 'references' | 'implementations';
export type LensTarget = { kind: LensKind; line: number; col: number; name: string };
export type Lens = LensTarget & { spans: TsSpan[] };

const hasMod = (s: TsSymbol, mod: string) => (s.modifiers ?? '').split(',').includes(mod);

// The symbols VS Code's TypeScript lenses go above, in navtree order: references on top-level functions, classes,
// interfaces, methods and exported constants; implementations on interfaces and abstract classes and members.
export function lensTargets(symbols: TsSymbol[], kinds: { references: boolean; implementations: boolean }) {
  const out: LensTarget[] = [];
  for (const s of symbols) {
    const at = { line: s.line, col: s.col, name: s.name };
    const refs =
      s.kind === 'class' ||
      s.kind === 'interface' ||
      s.kind === 'method' ||
      (s.kind === 'function' && s.depth === 0) ||
      (s.kind === 'const' && hasMod(s, 'export'));
    const impls = s.kind === 'interface' || ((s.kind === 'class' || s.kind === 'method') && hasMod(s, 'abstract'));
    if (kinds.references && refs) out.push({ kind: 'references', ...at });
    if (kinds.implementations && impls) out.push({ kind: 'implementations', ...at });
  }
  return out;
}

const label = (l: Lens) => {
  const n = l.spans.length;
  return `${n} ${l.kind === 'references' ? (n === 1 ? 'reference' : 'references') : n === 1 ? 'implementation' : 'implementations'}`;
};

class LensWidget extends WidgetType {
  constructor(
    readonly lenses: Lens[],
    readonly indent: number,
    readonly open: (view: EditorView, lens: Lens) => void,
  ) {
    super();
  }
  eq(other: LensWidget) {
    return other.indent === this.indent && other.lenses.map(label).join() === this.lenses.map(label).join();
  }
  toDOM(view: EditorView) {
    const el = document.createElement('div');
    el.className = 'cd-lens';
    el.style.paddingLeft = `calc(${this.indent}ch + var(--space-4))`;
    this.lenses.forEach((l, i) => {
      if (i) el.append(' | ');
      const item = document.createElement('span');
      item.textContent = label(l);
      item.className = l.spans.length ? 'cd-lens-item' : 'cd-lens-item cd-lens-empty';
      if (l.spans.length)
        item.addEventListener('mousedown', (e) => {
          e.preventDefault();
          this.open(view, l);
        });
      el.append(item);
    });
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

const setLenses = StateEffect.define<{ doc: Text; lenses: Lens[] }>();

function indentOf(state: EditorState, line: number) {
  const text = state.doc.line(line).text;
  let n = 0;
  for (const c of text) {
    if (c === ' ') n++;
    else if (c === '\t') n += state.tabSize;
    else break;
  }
  return n;
}

const lensField = (open: (view: EditorView, lens: Lens) => void) =>
  StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(set, tr) {
      for (const e of tr.effects)
        if (e.is(setLenses) && e.value.doc === tr.state.doc) {
          const byLine = new Map<number, Lens[]>();
          for (const l of e.value.lenses) byLine.set(l.line, [...(byLine.get(l.line) ?? []), l]);
          return Decoration.set(
            [...byLine].map(([line, lenses]) =>
              Decoration.widget({
                widget: new LensWidget(lenses, indentOf(tr.state, line), open),
                block: true,
                side: -1,
              }).range(tr.state.doc.line(line).from),
            ),
            true,
          );
        }
      return set.map(tr.changes);
    },
    provide: (f) => EditorView.decorations.from(f),
  });

type Ask = {
  symbols: (view: EditorView) => Promise<TsSymbol[] | null>;
  spans: (view: EditorView, kind: LensKind, pos: number) => Promise<TsSpan[] | null>;
  path: (view: EditorView) => string;
  open: (view: EditorView, lens: Lens) => void;
};

// Reference and implementation counts above the visible symbols, asked 500 ms after the text or scroll position
// stops changing and kept per text version; the symbol's own declaration is not counted.
export function codeLens(ask: Ask, kinds: { references: boolean; implementations: boolean }) {
  const plugin = ViewPlugin.fromClass(
    class {
      timer: ReturnType<typeof setTimeout> | undefined;
      doc: Text | null = null;
      symbols: Promise<TsSymbol[] | null> | null = null;
      counted = new Map<string, TsSpan[]>();
      constructor(readonly view: EditorView) {
        this.schedule(0);
      }
      update(u: ViewUpdate) {
        if (u.docChanged || u.viewportChanged) this.schedule(500);
      }
      schedule(ms: number) {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => void this.run(), ms);
      }
      async run() {
        const view = this.view;
        const doc = view.state.doc;
        if (doc !== this.doc) {
          this.doc = doc;
          this.symbols = ask.symbols(view);
          this.counted = new Map();
        }
        const symbols = await this.symbols;
        if (!symbols || view.state.doc !== doc) return;
        const first = doc.lineAt(view.viewport.from).number;
        const last = doc.lineAt(view.viewport.to).number;
        const targets = lensTargets(symbols, kinds).filter((t) => t.line <= doc.lines);
        const self = ask.path(view);
        for (const t of targets) {
          const key = `${t.kind}:${t.line}:${t.col}`;
          if (this.counted.has(key) || t.line < first || t.line > last) continue;
          const pos = Math.min(doc.line(t.line).from + t.col - 1, doc.length);
          const spans = await ask.spans(view, t.kind, pos);
          if (view.state.doc !== doc) return;
          this.counted.set(
            key,
            (spans ?? []).filter((s) => !(s.path === self && s.line === t.line && s.col === t.col)),
          );
        }
        const lenses = targets.flatMap((t) => {
          const spans = this.counted.get(`${t.kind}:${t.line}:${t.col}`);
          return spans ? [{ ...t, spans }] : [];
        });
        view.dispatch({ effects: setLenses.of({ doc, lenses }) });
      }
      destroy() {
        clearTimeout(this.timer);
      }
    },
  );
  return [lensField(ask.open), plugin];
}
