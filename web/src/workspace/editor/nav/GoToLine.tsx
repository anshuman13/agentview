import { useState, useSyncExternalStore, type MutableRefObject } from 'react';
import type { EditorView } from '@codemirror/view';
import { Overlay, TextField } from '../../../ui';
import { closeGoToLine, goToLine, goToTarget, onGoToLine } from '../find/find';
import { parseGoTo } from '../find/findQuery';

// VS Code's Go to Line quick input (Ctrl+G): `line` or `line:col`, Enter moves the caret there with the line centred.
export function GoToLine({ viewRef }: { viewRef: MutableRefObject<EditorView | null> }) {
  const target = useSyncExternalStore(onGoToLine, goToTarget);
  if (!target || target !== viewRef.current) return null;
  return <GoToLineInput view={target} />;
}

function GoToLineInput({ view }: { view: EditorView }) {
  const [text, setText] = useState('');
  const { doc, selection } = view.state;
  const at = doc.lineAt(selection.main.head);
  const to = parseGoTo(text, doc.lines);
  const note = to
    ? `Go to line ${to.line}${text.includes(':') || text.includes(',') ? `, character ${to.col}` : ''}.`
    : `Current Line: ${at.number}, Character: ${selection.main.head - at.from + 1}. Type a line number between 1 and ${doc.lines} to navigate to.`;
  const close = () => {
    closeGoToLine();
    view.focus();
  };
  return (
    <Overlay label="Go to Line" className="switcher" onClose={close}>
      <TextField
        bare
        autoFocus
        value={text}
        placeholder=":line[:column]"
        aria-label="Go to Line"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') close();
          else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            if (!to) return;
            closeGoToLine();
            goToLine(view, to.line, to.col);
          } else return;
          e.preventDefault();
        }}
      />
      <p className="muted small pick-note" role="status">
        {note}
      </p>
    </Overlay>
  );
}
