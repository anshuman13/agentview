import { Compartment, type EditorState, type Extension, Prec, StateEffect, StateField } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  GutterMarker,
  gutter,
  showTooltip,
  type Tooltip,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from '@codemirror/view';
import type { GitBlame } from '../../../../shared/protocol';
import { initials } from '../../ui';
import { addEditorCommands, type EditorCommand } from '../editor/commands';
import { age } from '../graph/GraphRow';
import { fetchBlame, fetchGraph } from '../graph/gitApi';
import { githubFile } from '../graph/github';
import { copy } from '../graph/CommitMenu';
import { cardView } from './BlameCard';
import { heat, inlineLabel, lineHashes, mapLines, recentChange, span, UNCOMMITTED } from './blameLogic';
import {
  gutterOn,
  ignoreWs,
  openCommit,
  recentOn,
  showHistory,
  toggleGutter,
  toggleIgnoreWs,
  toggleRecent,
} from './blameStore';
import '../../styles/features/blame.css';

// Editor blame (docs/features/workspace.md, "Source Control history"): inline text on the cursor line, an optional
// gutter with initials, age and an age tint, and a hover card on either. The per-line hashes follow edits; the
// editor is rebuilt after a save, which loads the blame again.

// `rev`: the commit a read-only revision view shows.
type Blamed = { blame: GitBlame | null; hashes: string[]; path: string; rev?: string };
const loaded = StateEffect.define<GitBlame>();
const blamed = StateField.define<Blamed>({
  create: () => ({ blame: null, hashes: [], path: '' }),
  update(v, tr) {
    for (const e of tr.effects)
      if (e.is(loaded)) return { ...v, blame: e.value, hashes: lineHashes(e.value, tr.state.doc.lines) };
    if (!v.blame || !tr.docChanged) return v;
    return { ...v, hashes: mapLines(v.hashes, tr.changes, tr.startState.doc, tr.newDoc) };
  },
});

// The hover card: shown after a short rest on a line, kept while the pointer is on it.
const card = StateEffect.define<{ line: number; hash: string } | null>();
const timers = new WeakMap<
  EditorView,
  { show?: ReturnType<typeof setTimeout>; hide?: ReturnType<typeof setTimeout> }
>();
const SHOW_MS = 350;
const HIDE_MS = 250;

function timerOf(view: EditorView) {
  const t = timers.get(view) ?? {};
  timers.set(view, t);
  return t;
}
function hover(view: EditorView, line: number) {
  const t = timerOf(view);
  clearTimeout(t.hide);
  clearTimeout(t.show);
  t.show = setTimeout(() => {
    const hash = view.state.field(blamed).hashes[line - 1];
    if (hash && view.state.field(cardField)?.line !== line) view.dispatch({ effects: card.of({ line, hash }) });
  }, SHOW_MS);
}
function unhover(view: EditorView) {
  const t = timerOf(view);
  clearTimeout(t.show);
  clearTimeout(t.hide);
  t.hide = setTimeout(() => view.state.field(cardField) && view.dispatch({ effects: card.of(null) }), HIDE_MS);
}

// The selected lines when the hovered line is inside the selection, else the hovered line.
function rangeAt(view: EditorView, line: number) {
  const { from, to } = view.state.selection.main;
  const [a, b] = [view.state.doc.lineAt(from).number, view.state.doc.lineAt(to).number];
  const [start, end] = from !== to && line >= a && line <= b ? [a, b] : [line, line];
  return { path: view.state.field(blamed).path, start, end };
}

type Card = Tooltip & { line: number };
const cardField = StateField.define<Card | null>({
  create: () => null,
  update(v, tr) {
    for (const e of tr.effects)
      if (e.is(card)) {
        if (!e.value) return null;
        const { line, hash } = e.value;
        return {
          line,
          pos: tr.state.doc.line(line).from,
          above: false,
          create: (view) =>
            cardView(
              {
                hash,
                line,
                blame: view.state.field(blamed).blame as GitBlame,
                lines: rangeAt(view, line),
                onDone: () => view.dispatch({ effects: card.of(null) }),
              },
              (on) => (on ? clearTimeout(timerOf(view).hide) : unhover(view)),
            ),
        };
      }
    return v && tr.docChanged ? null : v;
  },
  provide: (f) => showTooltip.from(f),
});

class InlineBlame extends WidgetType {
  constructor(
    readonly text: string,
    readonly line: number,
  ) {
    super();
  }
  eq(o: InlineBlame) {
    return o.text === this.text && o.line === this.line;
  }
  toDOM(view: EditorView) {
    const el = document.createElement('span');
    el.className = 'cm-blame-inline';
    el.textContent = this.text;
    el.addEventListener('mouseenter', () => hover(view, this.line));
    el.addEventListener('mouseleave', () => unhover(view));
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

function inline(view: EditorView): DecorationSet {
  const { blame, hashes } = view.state.field(blamed);
  if (!blame?.hunks.length) return Decoration.none;
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  if (!line.length && line.number === view.state.doc.lines) return Decoration.none;
  const hash = hashes[line.number - 1];
  if (!hash) return Decoration.none;
  const widget = new InlineBlame(inlineLabel(hash, blame), line.number);
  return Decoration.set([Decoration.widget({ widget, side: 1 }).range(line.to)]);
}

const inlinePlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = inline(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.selectionSet || u.startState.field(blamed) !== u.state.field(blamed))
        this.decorations = inline(u.view);
    }
  },
  { decorations: (p) => p.decorations },
);

class BlameMark extends GutterMarker {
  constructor(
    readonly text: string,
    readonly tint: string,
  ) {
    super();
    this.elementClass = tint;
  }
  eq(o: BlameMark) {
    return o.text === this.text && o.tint === this.tint;
  }
  toDOM() {
    return document.createTextNode(this.text);
  }
}

// One mark per line: the first line of each run of a commit names its author and age, every line carries the tint.
const blameGutter = Prec.high(
  gutter({
    class: 'cm-blame-gutter',
    lineMarker(view, block) {
      const { blame, hashes } = view.state.field(blamed);
      if (!blame?.hunks.length) return null;
      const n = view.state.doc.lineAt(block.from).number;
      if (block.from === block.to && n === view.state.doc.lines) return null;
      const hash = hashes[n - 1];
      const c = blame.commits[hash];
      if (!hash || hash === UNCOMMITTED || !c) return new BlameMark('', 'cm-blame-new');
      const first = n === 1 || hashes[n - 2] !== hash;
      const [oldest, newest] = span(blame);
      return new BlameMark(
        first ? `${initials(c.author)} ${age(c.at)}` : '',
        `cm-blame-h${heat(c.at, oldest, newest)}`,
      );
    },
    lineMarkerChange: (u) => u.startState.field(blamed) !== u.state.field(blamed),
    initialSpacer: () => new BlameMark('WW 11mo', ''),
    domEventHandlers: {
      mouseover(view, block) {
        hover(view, view.state.doc.lineAt(block.from).number);
        return false;
      },
      mouseout(view) {
        unhover(view);
        return false;
      },
    },
  }),
);

// The recent change line above line 1: the file's newest change and its author count; a click opens File history.
class RecentLine extends WidgetType {
  constructor(
    readonly text: string,
    readonly path: string,
  ) {
    super();
  }
  eq(o: RecentLine) {
    return o.text === this.text && o.path === this.path;
  }
  toDOM() {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'cm-blame-recent';
    el.textContent = this.text;
    el.title = 'File history';
    el.addEventListener('click', () => showHistory({ path: this.path }));
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

function recentLine(state: EditorState): DecorationSet {
  const { blame, hashes, path } = state.field(blamed);
  const lines = state.doc.line(state.doc.lines).length ? hashes : hashes.slice(0, -1);
  const text = blame && recentChange(blame, lines);
  if (!text) return Decoration.none;
  return Decoration.set([Decoration.widget({ widget: new RecentLine(text, path), block: true, side: -1 }).range(0)]);
}

const recentField = StateField.define<DecorationSet>({
  create: recentLine,
  update: (v, tr) => (tr.startState.field(blamed) === tr.state.field(blamed) ? v : recentLine(tr.state)),
  provide: (f) => EditorView.decorations.from(f),
});

const gutterSlot = new Compartment();
const recentSlot = new Compartment();

// Loads the blame once per editor and switches the gutter with the shared toggle.
const loader = (path: string, rev?: string) =>
  ViewPlugin.define((view) => {
    let live = true;
    let asked = 0;
    const load = () => {
      const n = ++asked;
      fetchBlame(path, rev, ignoreWs.get()).then(
        (b) => live && n === asked && view.dispatch({ effects: loaded.of(b) }),
        () => undefined,
      );
    };
    load();
    const offWs = ignoreWs.subscribe(load);
    const off = gutterOn.subscribe(() =>
      view.dispatch({ effects: gutterSlot.reconfigure(gutterOn.get() ? blameGutter : []) }),
    );
    const offRecent = recentOn.subscribe(() =>
      view.dispatch({ effects: recentSlot.reconfigure(recentOn.get() ? recentField : []) }),
    );
    return {
      destroy() {
        live = false;
        off();
        offRecent();
        offWs();
        const t = timers.get(view);
        clearTimeout(t?.show);
        clearTimeout(t?.hide);
      },
    };
  });

// With `rev` the blame of the file as it was in that commit, for a read-only revision view.
export function blame(path: string, rev?: string): Extension {
  return [
    blamed.init(() => ({ blame: null, hashes: [], path, rev })),
    cardField,
    inlinePlugin,
    gutterSlot.of(gutterOn.get() ? blameGutter : []),
    recentSlot.of(recentOn.get() ? recentField : []),
    loader(path, rev),
  ];
}

// A GitHub permalink to the selected lines (a selection ending at a line start leaves that line out) at the
// revision view's commit, else at HEAD; undefined when origin is not on GitHub.
async function linesLink(view: EditorView) {
  const b = view.state.field(blamed, false);
  if (!b?.path) return undefined;
  const { doc, selection } = view.state;
  const { from, to } = selection.main;
  const start = doc.lineAt(from).number;
  const last = doc.lineAt(to);
  const end = to > from && last.from === to ? last.number - 1 : last.number;
  const g = await fetchGraph(0, 'current', undefined, 1);
  const sha = b.rev ?? g.commits[0]?.hash;
  return sha ? githubFile(g.origin, sha, b.path, start, end) : undefined;
}

const BLAME_COMMANDS: EditorCommand[] = [
  {
    id: 'editor:copyGithubLines',
    label: 'Git: Copy GitHub Link to Lines',
    key: '',
    run: (view) => {
      if (!view.state.field(blamed, false)?.path) return false;
      copy(linesLink(view).then((url) => url ?? Promise.reject(new Error('origin is not on GitHub'))));
      return true;
    },
  },
  {
    id: 'editor:openGithubLines',
    label: 'Git: Open Lines on GitHub',
    key: '',
    run: (view) => {
      if (!view.state.field(blamed, false)?.path) return false;
      void linesLink(view).then((url) => url && window.open(url, '_blank', 'noreferrer'));
      return true;
    },
  },
  {
    id: 'editor:blameGutter',
    label: 'Git: Toggle Blame Gutter',
    key: '',
    run: () => {
      toggleGutter();
      return true;
    },
  },
  {
    id: 'editor:blameIgnoreWs',
    label: 'Git: Blame Ignoring Whitespace',
    key: '',
    run: () => {
      toggleIgnoreWs();
      return true;
    },
  },
  {
    id: 'editor:recentChange',
    label: 'Git: Toggle Recent Change Line',
    key: '',
    run: () => {
      toggleRecent();
      return true;
    },
  },
  {
    id: 'editor:blameCommit',
    label: 'Git: Open Commit of This Line',
    key: '',
    run: (view) => {
      const hash = view.state.field(blamed, false)?.hashes[
        view.state.doc.lineAt(view.state.selection.main.head).number - 1
      ];
      if (!hash || hash === UNCOMMITTED) return false;
      openCommit(hash);
      return true;
    },
  },
  {
    id: 'editor:fileHistory',
    label: 'Git: File history',
    key: '',
    run: (view) => {
      const path = view.state.field(blamed, false)?.path;
      if (!path) return false;
      showHistory({ path });
      return true;
    },
  },
  {
    id: 'editor:lineHistory',
    label: 'Git: Line history',
    key: '',
    run: (view) => {
      const path = view.state.field(blamed, false)?.path;
      if (!path) return false;
      const { doc, selection } = view.state;
      const { from, to } = selection.main;
      showHistory({ path, start: doc.lineAt(from).number, end: doc.lineAt(to).number });
      return true;
    },
  },
];
addEditorCommands(BLAME_COMMANDS);
