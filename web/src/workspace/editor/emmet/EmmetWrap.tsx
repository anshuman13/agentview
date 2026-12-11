import { type MutableRefObject, useState } from 'react';
import type { EditorView } from '@codemirror/view';
import { Overlay, TextField } from '../../../ui';
import { emmetWrapView, wrapWithAbbreviation } from './emmet';

// Emmet: Wrap with Abbreviation: Enter wraps the selected lines (or the caret's line) in the typed abbreviation.
export function EmmetWrap({ viewRef }: { viewRef: MutableRefObject<EditorView | null> }) {
  const view = emmetWrapView.use();
  if (!view || view !== viewRef.current) return null;
  return <WrapInput view={view} />;
}

function WrapInput({ view }: { view: EditorView }) {
  const [abbr, setAbbr] = useState('');
  const [failed, setFailed] = useState(false);
  const close = () => {
    emmetWrapView.set(null);
    view.focus();
  };
  return (
    <Overlay label="Wrap with Abbreviation" className="switcher" onClose={close}>
      <TextField
        bare
        autoFocus
        value={abbr}
        placeholder="Enter Abbreviation"
        aria-label="Wrap with Abbreviation"
        onChange={(e) => {
          setAbbr(e.target.value);
          setFailed(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') close();
          else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            emmetWrapView.set(null);
            if (wrapWithAbbreviation(view, abbr)) view.focus();
            else {
              emmetWrapView.set(view);
              setFailed(true);
            }
          } else return;
          e.preventDefault();
        }}
      />
      <p className="muted small pick-note" role="status">
        {failed ? `"${abbr}" is not an Emmet abbreviation.` : 'Press Enter to wrap the selection, Escape to cancel.'}
      </p>
    </Overlay>
  );
}
