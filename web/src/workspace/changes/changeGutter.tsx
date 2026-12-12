import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { Facet, RangeSet, StateEffect, StateField, type EditorState } from '@codemirror/state';
import { Decoration, EditorView, GutterMarker, WidgetType, gutter, keymap } from '@codemirror/view';
import { Button, IconButton, toast } from '../../ui';
import { addEditorCommands, keyLabel } from '../editor/commands';
import { errText } from '../../../../shared/util';
import { getState } from '../../app/store';
import { postGit } from '../fileApi';
import { fileAction } from '../editor/save/saveActions';
import { refresh } from './gitStatus';
import { type LineSpan, revertBlock, revertLines } from './revertBlock';
import { stageChange, stageLines, unstageChange, unstageLines } from './stageChange';
import { changeRanges, stepChange, type ChangeRange } from './changeRanges';
import { reloadIndexRev } from '../graph/RevisionFile';

// The HEAD text the editable view compares against.
const headText = Facet.define<string, string>({ combine: (v) => v[0] ?? '' });
// The file's path, for Stage Change.
const filePath = Facet.define<string, string>({ combine: (v) => v[0] ?? '' });
// The read-only HEAD against index diff of a staged file: its peek only offers Unstage Change.
const indexView = Facet.define<boolean, boolean>({ combine: (v) => v.some(Boolean) });
// The block index of the change whose peek is open.
const setPeek = StateEffect.define<number | null>();

class ChangeMarker extends GutterMarker {
  constructor(readonly kind: string) {
    super();
  }
  eq(other: ChangeMarker) {
    return other.kind === this.kind;
  }
  toDOM() {
    const el = document.createElement('div');
    el.className = `cd-chg cd-chg-${this.kind}`;
    return el;
  }
}

const markersOf = (state: EditorState, ranges: ChangeRange[]) =>
  RangeSet.of(
    ranges.flatMap((r) => {
      const kind = r.top ? 'delete-top' : r.kind;
      const out = [];
      for (let n = r.from; n <= r.to; n++) out.push(new ChangeMarker(kind).range(state.doc.line(n).from));
      return out;
    }),
  );

const changes = StateField.define<{ ranges: ChangeRange[]; markers: RangeSet<ChangeMarker> }>({
  create(state) {
    const ranges = changeRanges(state.facet(headText), state.doc.toString());
    return { ranges, markers: markersOf(state, ranges) };
  },
  update(value, tr) {
    if (!tr.docChanged) return value;
    const ranges = changeRanges(tr.state.facet(headText), tr.state.doc.toString());
    return { ranges, markers: markersOf(tr.state, ranges) };
  },
});

const rangesOf = (state: EditorState) => state.field(changes, false)?.ranges ?? null;

// Replaces the editor text with next, changing only the text between their common start and end.
function replaceText(view: EditorView, next: string) {
  const doc = view.state.doc.toString();
  let a = 0;
  while (a < doc.length && a < next.length && doc[a] === next[a]) a++;
  let b = 0;
  while (b < doc.length - a && b < next.length - a && doc[doc.length - 1 - b] === next[next.length - 1 - b]) b++;
  view.dispatch({
    changes: { from: a, to: doc.length - b, insert: next.slice(a, next.length - b) },
    effects: setPeek.of(null),
    userEvent: 'input.revert',
  });
  view.focus();
}

const revertChange = (view: EditorView, block: number) =>
  replaceText(view, revertBlock(view.state.facet(headText), view.state.doc.toString(), block));

function showChange(view: EditorView, range: ChangeRange, peek: boolean) {
  const at = view.state.doc.line(range.from).from;
  view.dispatch({
    selection: { anchor: at },
    effects: [EditorView.scrollIntoView(at, { y: 'center' }), ...(peek ? [setPeek.of(range.block)] : [])],
  });
}

const goToChange = (dir: 1 | -1) => (view: EditorView) => {
  const ranges = rangesOf(view.state);
  if (!ranges) return false;
  const line = view.state.doc.lineAt(view.state.selection.main.head).number;
  const range = stepChange(ranges, line, dir);
  if (range) showChange(view, range, view.state.field(peek) !== null);
  return true;
};

function Peek({ view, range, count }: { view: EditorView; range: ChangeRange; count: number }) {
  const step = (dir: 1 | -1) => {
    const ranges = rangesOf(view.state) ?? [];
    const next = ranges[(range.block + dir + ranges.length) % ranges.length];
    if (next) showChange(view, next, true);
  };
  const path = view.state.facet(filePath);
  const head = view.state.facet(headText);
  const index = view.state.facet(indexView);
  const label = range.kind === 'add' ? 'Added lines' : range.kind === 'delete' ? 'Deleted lines' : 'Changed lines';
  return (
    <div className={`cd-peek cd-peek-${range.kind}`}>
      <div className="cd-peek-bar">
        <span className="small">
          {label}, {range.block + 1} of {count}
        </span>
        {!index && (
          <Button small icon="add" onClick={() => void stageChange(path, head, view.state.doc.toString(), range.block)}>
            Stage Change
          </Button>
        )}
        <Button
          small
          icon="remove"
          onClick={() =>
            void unstageChange(path, head, view.state.doc.toString(), range.block).then(() => index && reloadIndexRev())
          }
        >
          Unstage Change
        </Button>
        {!index && (
          <Button small icon="discard" onClick={() => revertChange(view, range.block)}>
            Revert Change
          </Button>
        )}
        <IconButton icon="arrow-up" label="Previous Change (⇧⌥F5)" toolbar onClick={() => step(-1)} />
        <IconButton icon="arrow-down" label="Next Change (⌥F5)" toolbar onClick={() => step(1)} />
        <IconButton icon="close" label="Close" toolbar onClick={() => view.dispatch({ effects: setPeek.of(null) })} />
      </div>
      {range.old.length > 0 && <pre className="cd-peek-old">{range.old.join('\n')}</pre>}
    </div>
  );
}

class PeekWidget extends WidgetType {
  root: Root | null = null;
  constructor(
    readonly range: ChangeRange,
    readonly count: number,
  ) {
    super();
  }
  eq(other: PeekWidget) {
    return (
      other.range.block === this.range.block &&
      other.count === this.count &&
      other.range.kind === this.range.kind &&
      other.range.old.join('\n') === this.range.old.join('\n')
    );
  }
  toDOM(view: EditorView) {
    const dom = document.createElement('div');
    dom.className = 'cd-peek-host';
    this.root = createRoot(dom);
    const root = this.root;
    flushSync(() => root.render(<Peek view={view} range={this.range} count={this.count} />));
    return dom;
  }
  destroy() {
    const root = this.root;
    setTimeout(() => root?.unmount());
  }
  ignoreEvent() {
    return true;
  }
}

const peek = StateField.define<number | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setPeek)) return e.value;
    if (value === null || !tr.docChanged) return value;
    return null;
  },
  provide: (field) =>
    EditorView.decorations.compute([field, changes], (state) => {
      const block = state.field(field);
      const ranges = rangesOf(state) ?? [];
      const range = block === null ? undefined : ranges[block];
      if (!range) return Decoration.none;
      const line = state.doc.line(range.top ? 1 : range.to);
      const widget = Decoration.widget({
        widget: new PeekWidget(range, ranges.length),
        block: true,
        side: range.top ? -1 : 1,
      });
      return Decoration.set(widget.range(range.top ? line.from : line.to));
    }),
});

const KEYS = [
  { key: 'Alt-F5', run: goToChange(1), id: 'nextChange', label: 'Go to Next Change' },
  { key: 'Shift-Alt-F5', run: goToChange(-1), id: 'previousChange', label: 'Go to Previous Change' },
];

// VS Code's change bars in the editable view: green added, blue modified, a red triangle where lines were deleted,
// against the HEAD text. A click on a bar peeks the HEAD text with Stage Change and Revert Change; Alt+F5 steps through the changes.
export const changeGutter = (original: string, path: string, index = false) => [
  headText.of(original),
  filePath.of(path),
  indexView.of(index),
  changes,
  peek,
  keymap.of([
    ...KEYS,
    {
      key: 'Escape',
      run: (view) => {
        if (view.state.field(peek) === null) return false;
        view.dispatch({ effects: setPeek.of(null) });
        return true;
      },
    },
  ]),
  gutter({
    class: 'cd-change-gutter',
    markers: (view) => view.state.field(changes).markers,
    domEventHandlers: {
      mousedown(view, block) {
        const line = view.state.doc.lineAt(block.from).number;
        const range = rangesOf(view.state)?.find((r) => line >= r.from && line <= r.to);
        if (!range) return false;
        view.dispatch({ effects: setPeek.of(view.state.field(peek) === range.block ? null : range.block) });
        return true;
      },
    },
  }),
];

addEditorCommands(
  KEYS.map((k) => ({ id: `editor:${k.id}`, label: `Editor: ${k.label}`, key: keyLabel(k.key), run: k.run })),
);

// The selected lines, a caret counting as its line.
const selectedLines = (state: EditorState): LineSpan[] =>
  state.selection.ranges.map((r) => ({ from: state.doc.lineAt(r.from).number, to: state.doc.lineAt(r.to).number }));

// Runs a selected ranges command where the change bars show; elsewhere says why not.
const withChanges = (run: (view: EditorView, spans: LineSpan[]) => void) => (view: EditorView) => {
  if (!rangesOf(view.state)) toast('No changes against the last commit here');
  else run(view, selectedLines(view.state));
  return true;
};

function postFile(action: 'stage' | 'unstage') {
  const path = getState().ui.openFile;
  if (!path) return true;
  postGit(action, { paths: [path] })
    .then(() => toast(action === 'stage' ? 'File staged' : 'File unstaged', { tone: 'ok' }))
    .catch((err) => toast(errText(err), { tone: 'err' }))
    .finally(() => void refresh());
  return true;
}

addEditorCommands([
  {
    id: 'editor:git.stageRanges',
    label: 'Git: Stage Selected Ranges',
    key: '',
    run: withChanges((view, spans) => {
      if (view.state.facet(indexView)) toast('These lines are already staged');
      else void stageLines(view.state.facet(filePath), view.state.doc.toString(), spans);
    }),
  },
  {
    id: 'editor:git.unstageRanges',
    label: 'Git: Unstage Selected Ranges',
    key: '',
    run: withChanges((view, spans) => {
      const index = view.state.facet(indexView);
      const path = view.state.facet(filePath);
      void unstageLines(path, view.state.facet(headText), view.state.doc.toString(), spans).then(
        () => index && reloadIndexRev(),
      );
    }),
  },
  {
    id: 'editor:git.revertRanges',
    label: 'Git: Revert Selected Ranges',
    key: '',
    run: withChanges((view, spans) => {
      if (view.state.facet(indexView)) return toast('Unstage these lines to revert them');
      const next = revertLines(view.state.facet(headText), view.state.doc.toString(), spans);
      if (next === view.state.doc.toString()) return toast('No change in the selection');
      fileAction('revertRanges', () => replaceText(view, next))();
    }),
  },
  { id: 'editor:git.stageFile', label: 'Git: Stage File', key: '', run: () => postFile('stage') },
  {
    id: 'editor:git.unstageFile',
    label: 'Git: Unstage File',
    key: '',
    run: () => postFile('unstage'),
  },
  { id: 'editor:git.openChanges', label: 'Git: Open Changes', key: '', run: fileAction('openChanges') },
]);
