import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, keymap, WidgetType } from '@codemirror/view';
import type { TsSpan } from '../../../../../shared/protocol';
import { IconButton } from '../../../ui';

// The definition shown under the caret's line: where it is and the lines from it on.
type PeekTarget = { at: number; span: TsSpan; lines: string[] };

export const setPeekDefinition = StateEffect.define<PeekTarget | null>();
const PEEK_LINES = 12;

export const peekLines = (text: string, line: number) => text.split('\n').slice(line - 1, line - 1 + PEEK_LINES);

function Peek({
  view,
  target,
  open,
}: {
  view: EditorView;
  target: PeekTarget;
  open: (view: EditorView, span: TsSpan) => void;
}) {
  const close = () => {
    view.dispatch({ effects: setPeekDefinition.of(null) });
    view.focus();
  };
  return (
    <div className="cd-peek cd-peek-definition">
      <div className="cd-peek-bar">
        <span className="small">
          {target.span.path}:{target.span.line}
        </span>
        <IconButton
          icon="go-to-file"
          label="Open Definition"
          toolbar
          onClick={() => {
            close();
            open(view, target.span);
          }}
        />
        <IconButton icon="close" label="Close" toolbar onClick={close} />
      </div>
      <pre className="cd-peek-lines">{target.lines.join('\n')}</pre>
    </div>
  );
}

class PeekWidget extends WidgetType {
  root: Root | null = null;
  constructor(
    readonly target: PeekTarget,
    readonly open: (view: EditorView, span: TsSpan) => void,
  ) {
    super();
  }
  eq(other: PeekWidget) {
    return other.target === this.target;
  }
  toDOM(view: EditorView) {
    const dom = document.createElement('div');
    dom.className = 'cd-peek-host';
    this.root = createRoot(dom);
    const root = this.root;
    flushSync(() => root.render(<Peek view={view} target={this.target} open={this.open} />));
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

// Alt+F12's inline block widget with the definition's lines under the caret's line; Esc or an edit closes it.
export function peekDefinition(open: (view: EditorView, span: TsSpan) => void) {
  const field = StateField.define<PeekTarget | null>({
    create: () => null,
    update(value, tr) {
      for (const e of tr.effects) if (e.is(setPeekDefinition)) return e.value;
      return tr.docChanged ? null : value;
    },
    provide: (f) =>
      EditorView.decorations.compute([f], (state) => {
        const target = state.field(f);
        if (!target) return Decoration.none;
        const end = state.doc.lineAt(Math.min(target.at, state.doc.length)).to;
        const widget = Decoration.widget({ widget: new PeekWidget(target, open), block: true, side: 1 });
        return Decoration.set(widget.range(end));
      }),
  });
  return [
    field,
    keymap.of([
      {
        key: 'Escape',
        run: (view) => {
          if (!view.state.field(field)) return false;
          view.dispatch({ effects: setPeekDefinition.of(null) });
          return true;
        },
      },
    ]),
  ];
}
