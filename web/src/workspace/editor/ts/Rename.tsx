import { useState, type MutableRefObject } from 'react';
import type { EditorView } from '@codemirror/view';
import type { TsFileEdits } from '../../../../../shared/protocol';
import { Confirm, type ConfirmRequest, cssVars, TextField, toast } from '../../../ui';
import { errText } from '../../../../../shared/util';
import { formatTarget } from '../save/format';
import { requestTs, tsRename } from './tsClient';
import { applyTsEdits, plural, unopenedOf } from './tsEdits';

async function applyRename(files: TsFileEdits[], unopened: Set<string>, readChat?: string) {
  const failed = await applyTsEdits(files, unopened, readChat, 'input.rename');
  const edits = files.reduce((n, f) => n + f.edits.length, 0);
  toast(
    `Renamed ${plural(edits, 'occurrence')} in ${plural(files.length, 'file')}${failed.length ? `, failed in ${failed.join(', ')}` : ''}`,
    { tone: failed.length ? 'err' : 'default' },
  );
}

// F2's inline input under the symbol: Enter renames it everywhere tsserver finds it. Files that are not open are
// written only after a Confirm naming them and their edit counts.
export function Rename({ viewRef }: { viewRef: MutableRefObject<EditorView | null> }) {
  const target = tsRename.use();
  if (!target || target.view !== viewRef.current) return null;
  return <RenameInput key={target.from} {...target} />;
}

function RenameInput({ view, from, name }: { view: EditorView; from: number; name: string }) {
  const [text, setText] = useState(name);
  const [ask, setAsk] = useState<ConfirmRequest | null>(null);
  const at = view.coordsAtPos(from);
  const close = () => {
    tsRename.set(null);
    view.focus();
  };
  const submit = async () => {
    const to = text.trim();
    if (!to || to === name) return close();
    const r = await requestTs(view, 'rename', from, undefined, undefined, to);
    if (!r || !('rename' in r)) {
      toast(r && 'error' in r ? r.error : 'Rename failed', { tone: 'err' });
      return close();
    }
    const readChat = view.state.facet(formatTarget)?.chat;
    const unopened = unopenedOf(r.rename);
    const run = () => applyRename(r.rename, unopened, readChat).catch((e) => toast(errText(e), { tone: 'err' }));
    if (!unopened.size) {
      await run();
      return close();
    }
    const edits = r.rename.reduce((n, f) => n + f.edits.length, 0);
    setAsk({
      title: `Rename '${name}' to '${to}'?`,
      detail: `${plural(edits, 'edit')} in ${plural(r.rename.length, 'file')}. Files that are not open are saved at once.`,
      body: (
        <ul className="ex-replace-files">
          {r.rename.map((f) => (
            <li key={f.path}>
              {f.path} <span className="small">({f.edits.length})</span>
            </li>
          ))}
        </ul>
      ),
      action: 'Rename',
      icon: 'edit',
      run,
    });
  };
  if (ask) return <Confirm {...ask} onClose={close} />;
  if (!at) return null;
  return (
    <div className="cd-rename" style={cssVars({ '--x': `${at.left}px`, '--y': `${at.bottom + 2}px` })}>
      <TextField
        bare
        autoFocus
        value={text}
        aria-label="Rename Symbol"
        onFocus={(e) => e.target.select()}
        onBlur={() => !ask && close()}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') close();
          else if (e.key === 'Enter' && !e.nativeEvent.isComposing) void submit();
          else return;
          e.preventDefault();
        }}
      />
      <span className="small muted">Enter to Rename</span>
    </div>
  );
}
