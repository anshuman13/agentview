import { useEffect, useRef } from 'react';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { isDark, useThemeName } from '../../../app/theme';
import { Dialog, Button } from '../../../ui';
import { DiagramSvg, useDiagram } from './Diagram';
import { useDiagramEditor } from './useDiagramEditor';

function SourceField({ initial, onChange }: { initial: string; onChange: (text: string) => void }) {
  const parent = useRef<HTMLDivElement>(null);
  const dark = isDark(useThemeName());
  const change = useRef(onChange);
  change.current = onChange;
  // biome-ignore lint/correctness/useExhaustiveDependencies: initial is the first text only; later edits come from the editor
  useEffect(() => {
    const view = new EditorView({
      // biome-ignore lint/style/noNonNullAssertion: the effect runs after the ref's element mounts
      parent: parent.current!,
      state: EditorState.create({
        doc: initial,
        extensions: [
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          EditorView.lineWrapping,
          EditorView.theme({}, { dark }),
          EditorView.updateListener.of((u) => u.docChanged && change.current(u.state.doc.toString())),
        ],
      }),
    });
    view.focus();
    return () => view.destroy();
  }, [dark]);
  return <div ref={parent} className="dia-ed-src" role="group" aria-label="Diagram source" />;
}

function Preview({ src }: { src: string }) {
  const r = useDiagram(src);
  if (!r) return <div className="dia-ed-view" />;
  return (
    <div className="dia-ed-view">
      {'svg' in r ? <DiagramSvg svg={r.svg} /> : <div className="md-dia-err">{r.error}</div>}
    </div>
  );
}

export function DiagramEditor({ src, onClose }: { src: string; onClose: () => void }) {
  const ed = useDiagramEditor(src, onClose);
  return (
    <Dialog bare title="Edit diagram" onClose={onClose} className="dia-ed">
      <div className="dia-ed-panes">
        <SourceField initial={ed.text} onChange={ed.setText} />
        <Preview src={ed.preview} />
      </div>
      <div className="dia-ed-foot">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" disabled={!ed.canSend} onClick={ed.send}>
          Send to chat
        </Button>
      </div>
    </Dialog>
  );
}
