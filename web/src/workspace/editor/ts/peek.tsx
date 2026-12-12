import { useEffect, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { Compartment, EditorState, StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, keymap, lineNumbers, WidgetType } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { syntaxHighlighting } from '@codemirror/language';
import { classHighlighter } from '@lezer/highlight';
import type { TsSpan } from '../../../../../shared/protocol';
import { getState } from '../../../app/store';
import { isDark, useThemeName } from '../../../app/theme';
import { IconButton, ListRow, RowList } from '../../../ui';
import { languageFor } from '../../../ui/code/codeHighlight';
import { fileRequest } from '../../fileApi';
import { bufferKey, getBuffer, setBuffer } from '../buffers';
import { readEol } from '../save/eol';
import { formatTarget } from '../save/format';
import { sharedDoc, viewOf } from '../sharedDoc';
import { getGroups, getTabs, setTabs } from '../tabs/tabStore';
import { openTab } from '../tabs/tabs';
import { offsetOf } from './tsApi';

// What Alt+F12 or Shift+F12 found: the definitions or the references of the symbol named.
export type PeekTarget = { kind: 'definition' | 'references'; name: string; spans: TsSpan[] };
type Open = (view: EditorView, span: TsSpan) => void;
// The file a peek shows: its buffer key, the chat it is read through and its text on disk.
type PeekFile = { key: string; path: string; chat?: string; disk: string; mtime?: number };

export const setPeek = StateEffect.define<{ at: number; target: PeekTarget } | null>();

async function loadFile(host: EditorView, path: string): Promise<PeekFile> {
  const chat = host.state.facet(formatTarget)?.chat;
  const r = await fileRequest(path, undefined, chat);
  if (!r.ok) throw new Error(`Cannot read ${path}`);
  const d = (await r.json()) as { content: string; mtime?: number };
  return { key: bufferKey(getState().session.id, path), path, chat, disk: readEol(path, d.content), mtime: d.mtime };
}

// An edit in the peek is unsaved text of its file, which gets a tab when it has none.
function keepEdit(f: PeekFile, text: string) {
  const b = getBuffer(f.key);
  setBuffer(f.key, text === f.disk ? null : { text, mtime: b?.mtime ?? f.mtime, from: b?.from ?? f.chat });
  if (!getTabs().files.includes(f.path) && !getGroups().other.tabs.files.includes(f.path))
    setTabs(openTab(getTabs(), f.path));
}

const showSpan = StateEffect.define<TsSpan>();
const hitLines = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    for (const e of tr.effects)
      if (e.is(showSpan)) {
        const doc = tr.state.doc;
        const lines = [];
        for (let n = e.value.line; n <= Math.min(e.value.endLine, doc.lines); n++)
          lines.push(Decoration.line({ class: 'cd-peek-hit' }).range(doc.line(n).from));
        return Decoration.set(lines);
      }
    return deco.map(tr.changes);
  },
  provide: (f) => EditorView.decorations.from(f),
});

function revealSpan(view: EditorView, span: TsSpan) {
  const pos = Math.min(offsetOf(view.state.doc, span.line, span.col), view.state.doc.length);
  view.dispatch({
    selection: { anchor: pos },
    effects: [showSpan.of(span), EditorView.scrollIntoView(pos, { y: 'center' })],
  });
}

// The editable file under the peek's bar: the same buffer as its tab, so an edit marks that tab dirty.
function PeekEditor({ file, span, close }: { file: PeekFile; span: TsSpan; close: () => void }) {
  const parent = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const dark = isDark(useThemeName());
  const theme = useRef(new Compartment());
  const shut = useRef(close);
  shut.current = close;
  const shown = useRef(span);
  shown.current = span;
  useEffect(() => {
    const lang = new Compartment();
    const text = viewOf(file.key)?.state.doc.toString() ?? getBuffer(file.key)?.text ?? file.disk;
    const v = new EditorView({
      parent: parent.current ?? undefined,
      state: EditorState.create({
        doc: text,
        extensions: [
          lineNumbers(),
          history(),
          keymap.of([
            {
              key: 'Escape',
              run: () => {
                shut.current();
                return true;
              },
            },
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          syntaxHighlighting(classHighlighter),
          theme.current.of(EditorView.theme({}, { dark: document.documentElement.dataset.theme === 'dark' })),
          lang.of([]),
          hitLines,
          sharedDoc(file.key),
          EditorView.updateListener.of((u) => u.docChanged && keepEdit(file, u.state.doc.toString())),
        ],
      }),
    });
    view.current = v;
    revealSpan(v, shown.current);
    void languageFor(file.path).then((l) => l && v.dispatch({ effects: lang.reconfigure(l) }));
    return () => {
      view.current = null;
      v.destroy();
    };
  }, [file]);
  useEffect(() => {
    view.current?.dispatch({ effects: theme.current.reconfigure(EditorView.theme({}, { dark })) });
  }, [dark]);
  useEffect(() => {
    if (view.current) revealSpan(view.current, span);
  }, [span]);
  return <div ref={parent} className="cd-peek-editor" />;
}

function Peek({ host, target, open }: { host: EditorView; target: PeekTarget; open: Open }) {
  const [index, setIndex] = useState(0);
  const span = target.spans[index];
  const [file, setFile] = useState<PeekFile | string | null>(null);
  useEffect(() => {
    let live = true;
    loadFile(host, span.path).then(
      (f) => live && setFile(f),
      (e: Error) => live && setFile(e.message),
    );
    return () => {
      live = false;
    };
  }, [host, span.path]);
  const close = () => {
    host.dispatch({ effects: setPeek.of(null) });
    host.focus();
  };
  const openAt = (s: TsSpan) => {
    close();
    open(host, s);
  };
  const files = new Set(target.spans.map((s) => s.path)).size;
  const title =
    target.kind === 'references'
      ? `'${target.name}': ${target.spans.length} references in ${files} ${files === 1 ? 'file' : 'files'}`
      : `${span.path}:${span.line}`;
  const many = target.kind === 'references' || target.spans.length > 1;
  return (
    <div className={`cd-peek cd-peek-${target.kind}`}>
      <div className="cd-peek-bar">
        <span className="small">{title}</span>
        <IconButton icon="go-to-file" label="Open in Editor" toolbar onClick={() => openAt(span)} />
        <IconButton icon="close" label="Close" toolbar onClick={close} />
      </div>
      <div className="cd-peek-body">
        {file && typeof file === 'object' && file.path === span.path ? (
          <PeekEditor file={file} span={span} close={close} />
        ) : (
          <div className="cd-peek-editor small">{typeof file === 'string' ? file : ''}</div>
        )}
        {many && (
          <RowList label="Locations" className="cd-peek-list" onKeyDown={(e) => e.key === 'Escape' && close()}>
            {target.spans.map((s, i) => (
              <ListRow
                key={`${s.path}:${s.line}:${s.col}`}
                size="nav"
                selected={i === index}
                label={`${s.path.split('/').pop()}:${s.line}`}
                description={s.text?.trim()}
                tip={`${s.path}:${s.line}`}
                onFocus={() => setIndex(i)}
                onClick={(e) => (e.type === 'keydown' ? openAt(s) : setIndex(i))}
                onDoubleClick={() => openAt(s)}
              />
            ))}
          </RowList>
        )}
      </div>
    </div>
  );
}

class PeekWidget extends WidgetType {
  root: Root | null = null;
  constructor(
    readonly target: PeekTarget,
    readonly open: Open,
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
    flushSync(() => root.render(<Peek host={view} target={this.target} open={this.open} />));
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

// Alt+F12 and Shift+F12: an inline block under the caret's line with the target file in an editable view and, for
// references, the locations beside it; Esc closes it.
export function peekWidget(open: Open) {
  const field = StateField.define<{ at: number; target: PeekTarget } | null>({
    create: () => null,
    update(value, tr) {
      for (const e of tr.effects) if (e.is(setPeek)) return e.value;
      return value && tr.docChanged ? { ...value, at: tr.changes.mapPos(value.at) } : value;
    },
    provide: (f) =>
      EditorView.decorations.compute([f], (state) => {
        const peek = state.field(f);
        if (!peek) return Decoration.none;
        const end = state.doc.lineAt(Math.min(peek.at, state.doc.length)).to;
        const widget = Decoration.widget({ widget: new PeekWidget(peek.target, open), block: true, side: 1 });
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
          view.dispatch({ effects: setPeek.of(null) });
          return true;
        },
      },
    ]),
  ];
}
