import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { type EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { classHighlighter, highlightTree } from '@lezer/highlight';
import { addEditorCommands } from '../commands';
import { minimap } from '../settings';

// VS Code's minimap: each line drawn 2px tall and each character 1px wide in its token colour, the visible range
// shaded; a click centres that line, dragging scrolls. Hidden when the editor is narrower than 900px.
const WIDTH = 80;
const ROW = 2;
const MIN_EDITOR = 900;
// Typing redraws the minimap once it pauses this long; a redraw on every keystroke cost 3 to 4 ms in a 1,200-line file.
const REDRAW_MS = 150;

type Measured = {
  on: boolean;
  height: number;
  right: number;
  offset: number;
  first: number;
  last: number;
};

// Draws the non-blank runs of a token's text from column `col`; returns the column after it.
function paintText(g: CanvasRenderingContext2D, text: string, col: number, tab: number, y: number): number {
  let run = -1;
  const flush = () => {
    if (run >= 0 && run < WIDTH) g.fillRect(run, y, Math.min(col, WIDTH) - run, ROW - 0.5);
    run = -1;
  };
  for (const ch of text) {
    if (ch === ' ' || ch === '\t') {
      flush();
      col += ch === '\t' ? tab : 1;
    } else {
      if (run < 0) run = col;
      col += 1;
    }
  }
  flush();
  return col;
}

const plugin = ViewPlugin.fromClass(
  class {
    dom: HTMLElement;
    canvas: HTMLCanvasElement;
    shade: HTMLElement;
    colors = new Map<string, string>();
    drawn = '';
    dirty = true;
    timer = 0;
    m: Measured | null = null;
    constructor(readonly view: EditorView) {
      this.dom = view.dom.appendChild(document.createElement('div'));
      this.dom.className = 'cd-minimap';
      this.dom.setAttribute('aria-hidden', 'true');
      this.dom.style.width = `${WIDTH}px`;
      this.canvas = this.dom.appendChild(document.createElement('canvas'));
      this.shade = this.dom.appendChild(document.createElement('div'));
      this.shade.className = 'cd-minimap-shade';
      this.dom.addEventListener('mousedown', this.press);
      view.scrollDOM.addEventListener('scroll', this.schedule, { passive: true });
      this.schedule();
    }
    schedule = () => this.view.requestMeasure({ key: this, read: () => this.read(), write: (m) => this.write(m) });
    read(): Measured {
      const { view } = this;
      const s = view.scrollDOM;
      const lines = view.state.doc.lines;
      const height = s.clientHeight;
      const total = lines * ROW;
      const range = s.scrollHeight - s.clientHeight;
      const offset = total > height && range > 0 ? (s.scrollTop / range) * (total - height) : 0;
      const at = (y: number) => view.state.doc.lineAt(view.lineBlockAtHeight(y).from).number;
      return {
        on: view.dom.clientWidth >= MIN_EDITOR,
        height,
        right: s.offsetWidth - s.clientWidth,
        offset,
        first: at(s.scrollTop),
        last: at(s.scrollTop + s.clientHeight - 1),
      };
    }
    write(m: Measured) {
      this.m = m;
      const { view } = this;
      if (this.dom.hidden === m.on) this.dom.hidden = !m.on;
      view.scrollDOM.style.marginRight = m.on ? `${WIDTH}px` : '';
      if (!m.on) return;
      Object.assign(this.dom.style, { top: `${view.scrollDOM.offsetTop}px`, height: `${m.height}px` });
      Object.assign(this.shade.style, {
        top: `${(m.first - 1) * ROW - m.offset}px`,
        height: `${(m.last - m.first + 1) * ROW}px`,
      });
      const key = `${m.height}:${Math.round(m.offset)}`;
      if (!this.dirty && key === this.drawn) return;
      this.dirty = false;
      this.drawn = key;
      this.draw(m);
    }
    color(cls: string): string {
      let c = this.colors.get(cls);
      if (c) return c;
      const probe = this.dom.appendChild(document.createElement('span'));
      probe.className = cls;
      c = getComputedStyle(cls ? probe : this.view.contentDOM).color;
      probe.remove();
      this.colors.set(cls, c);
      return c;
    }
    draw(m: Measured) {
      const { state } = this.view;
      const ratio = window.devicePixelRatio || 1;
      const cv = this.canvas;
      if (cv.width !== Math.floor(WIDTH * ratio) || cv.height !== Math.floor(m.height * ratio)) {
        cv.width = WIDTH * ratio;
        cv.height = m.height * ratio;
        Object.assign(cv.style, { width: `${WIDTH}px`, height: `${m.height}px` });
      }
      const g = cv.getContext('2d');
      if (!g) return;
      g.setTransform(ratio, 0, 0, ratio, 0, 0);
      g.clearRect(0, 0, WIDTH, m.height);
      g.globalAlpha = 0.7;
      const top = Math.floor(m.offset / ROW) + 1;
      const end = Math.min(state.doc.lines, top + Math.ceil(m.height / ROW));
      if (top > end) return;
      const tree = ensureSyntaxTree(state, state.doc.line(end).to, 50) ?? syntaxTree(state);
      for (let n = top; n <= end; n++) {
        const line = state.doc.line(n);
        const y = (n - 1) * ROW - m.offset;
        let at = line.from;
        let col = 0;
        const seg = (to: number, cls = '') => {
          if (to <= at) return;
          g.fillStyle = this.color(cls);
          col = paintText(g, state.doc.sliceString(at, to), col, state.tabSize, y);
          at = to;
        };
        highlightTree(
          tree,
          classHighlighter,
          (a, b, cls) => {
            seg(a);
            seg(b, cls);
          },
          line.from,
          line.to,
        );
        seg(line.to);
      }
    }
    press = (e: MouseEvent) => {
      const { view, m } = this;
      if (!m || e.button !== 0) return;
      e.preventDefault();
      const s = view.scrollDOM;
      const box = this.dom.getBoundingClientRect();
      const shade = this.shade.getBoundingClientRect();
      if (e.clientY < shade.top || e.clientY > shade.bottom) {
        const n = Math.min(view.state.doc.lines, Math.max(1, Math.floor((e.clientY - box.top + m.offset) / ROW) + 1));
        s.scrollTop = view.lineBlockAt(view.state.doc.line(n).from).top - s.clientHeight / 2;
      }
      const startY = e.clientY;
      const startTop = s.scrollTop;
      const span = Math.min(view.state.doc.lines * ROW, m.height) - shade.height;
      const rate = span > 0 ? (s.scrollHeight - s.clientHeight) / span : 0;
      const move = (ev: MouseEvent) => {
        s.scrollTop = startTop + (ev.clientY - startY) * rate;
      };
      const up = () => {
        window.removeEventListener('mousemove', move);
        window.removeEventListener('mouseup', up);
      };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up);
    };
    update(u: ViewUpdate) {
      if (u.docChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) {
        clearTimeout(this.timer);
        this.timer = window.setTimeout(() => {
          this.dirty = true;
          this.schedule();
        }, REDRAW_MS);
      }
      if (u.geometryChanged || u.viewportChanged) this.schedule();
    }
    destroy() {
      clearTimeout(this.timer);
      this.view.scrollDOM.removeEventListener('scroll', this.schedule);
      this.view.scrollDOM.style.marginRight = '';
      this.dom.remove();
    }
  },
);

export const minimapView = plugin;

addEditorCommands([
  {
    id: 'editor:toggleMinimap',
    label: 'Editor: Toggle Minimap',
    key: '',
    run: () => {
      minimap.save(!minimap.get());
      return true;
    },
  },
]);
