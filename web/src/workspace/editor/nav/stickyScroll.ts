import { syntaxTree } from '@codemirror/language';
import { type EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { classHighlighter, highlightTree } from '@lezer/highlight';
import { addEditorCommands } from '../commands';
import { stickyScroll } from '../settings';
import { stickyLines } from './scopes';

// VS Code's sticky scroll: the header lines of the scopes the top line is inside stay pinned over the editor's top,
// at most 5; a click on one scrolls to it and puts the caret there.
function rowDom(view: EditorView, n: number, gutter: number): HTMLElement {
  const { state } = view;
  const line = state.doc.line(n);
  const row = document.createElement('div');
  row.className = 'cd-sticky-row';
  row.dataset.line = String(n);
  const num = row.appendChild(document.createElement('span'));
  num.className = 'cd-sticky-num';
  num.style.width = `${gutter}px`;
  num.textContent = String(n);
  const code = row.appendChild(document.createElement('span'));
  code.className = 'cd-sticky-code';
  let at = line.from;
  const put = (to: number, cls = '') => {
    if (to <= at) return;
    const span = code.appendChild(document.createElement('span'));
    if (cls) span.className = cls;
    span.textContent = state.doc.sliceString(at, to);
    at = to;
  };
  highlightTree(
    syntaxTree(state),
    classHighlighter,
    (from, to, cls) => {
      put(from);
      put(to, cls);
    },
    line.from,
    line.to,
  );
  put(line.to);
  return row;
}

type Measured = { lines: number[]; gutter: number; top: number; right: number; left: number };

const plugin = ViewPlugin.fromClass(
  class {
    dom: HTMLElement;
    shown = '';
    constructor(readonly view: EditorView) {
      this.dom = view.dom.appendChild(document.createElement('div'));
      this.dom.className = 'cd-sticky';
      this.dom.addEventListener('mousedown', this.click);
      view.scrollDOM.addEventListener('scroll', this.schedule, { passive: true });
      this.schedule();
    }
    schedule = () => this.view.requestMeasure({ key: this, read: () => this.read(), write: (m) => this.write(m) });
    read(): Measured {
      const { view } = this;
      const box = view.scrollDOM.getBoundingClientRect();
      const block = view.lineBlockAtHeight(box.top + 1 - view.documentTop);
      const top = view.state.doc.lineAt(block.from).number;
      return {
        lines: view.state.doc.length ? stickyLines(view.state, top) : [],
        gutter: (view.dom.querySelector('.cm-gutters') as HTMLElement | null)?.offsetWidth ?? 0,
        top: view.scrollDOM.offsetTop,
        right: view.scrollDOM.offsetWidth - view.scrollDOM.clientWidth,
        left: view.scrollDOM.scrollLeft,
      };
    }
    write({ lines, gutter, top, right, left }: Measured) {
      const key = `${lines.join(',')}:${gutter}:${this.view.state.doc.length}`;
      Object.assign(this.dom.style, { top: `${top}px`, right: `${right}px` });
      this.dom.style.setProperty('--sticky-left', `${-left}px`);
      if (this.dom.hidden !== !lines.length) this.dom.hidden = !lines.length;
      if (key === this.shown) return;
      this.shown = key;
      this.dom.replaceChildren(...lines.map((n) => rowDom(this.view, n, gutter)));
    }
    click = (e: MouseEvent) => {
      const row = (e.target as Element).closest<HTMLElement>('.cd-sticky-row');
      if (!row) return;
      e.preventDefault();
      const { view } = this;
      const line = view.state.doc.line(Number(row.dataset.line));
      const index = [...this.dom.children].indexOf(row);
      view.dispatch({ selection: { anchor: line.from } });
      view.scrollDOM.scrollTop = view.lineBlockAt(line.from).top - index * view.defaultLineHeight;
      view.focus();
    };
    update(u: ViewUpdate) {
      if (u.docChanged || u.geometryChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state))
        this.schedule();
    }
    destroy() {
      this.view.scrollDOM.removeEventListener('scroll', this.schedule);
      this.dom.remove();
    }
  },
);

export const stickyScrollView = plugin;

addEditorCommands([
  {
    id: 'editor:toggleStickyScroll',
    label: 'Editor: Toggle Sticky Scroll',
    key: '',
    run: () => {
      stickyScroll.save(!stickyScroll.get());
      return true;
    },
  },
]);
