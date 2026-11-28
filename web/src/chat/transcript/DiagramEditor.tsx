import { useEffect, useRef } from 'react';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { isDark, useThemeName } from '../../app/theme';
import { Sheet } from '../../ui/Sheet';
import { Button } from '../../ui/Button';
import { DiagramSvg, useDiagram } from './Diagram';
import { useDiagramEditor } from './useDiagramEditor';

function SourceField({ initial, onChange }: { initial: string; onChange: (text: string) => void }) {
  const parent = useRef<HTMLDivElement>(null);
  const dark = isDark(useThemeName());
  const change = useRef(onChange);
  change.current = onChange;
  useEffect(() => {
    const view = new EditorView({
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
  return <div ref={parent} className="dia-ed-src" aria-label="Diagram source" />;
}

function Preview({ src }: { src: string }) {
  const r = useDiagram(src);
  if (!r) return <div className="dia-ed-view" />;
  return <div className="dia-ed-view">{'svg' in r ? <DiagramSvg svg={r.svg} /> : <div className="md-dia-err">{r.error}</div>}</div>;
}

export function DiagramEditor({ src, onClose }: { src: string; onClose: () => void }) {
  const ed = useDiagramEditor(src, onClose);
  return (
    <Sheet label="Edit diagram" onClose={onClose} className="as-dialog dia-ed" noSwipe>
      <div className="dia-ed-panes">
        <SourceField initial={ed.text} onChange={ed.setText} />
        <Preview src={ed.preview} />
      </div>
      <div className="dia-ed-foot">
        <Button variant="plain" onClick={onClose}>Cancel</Button>
        <Button variant="filled" disabled={!ed.canSend} onClick={ed.send}>Send to chat</Button>
      </div>
    </Sheet>
  );
}
