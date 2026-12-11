import type { MutableRefObject } from 'react';
import type { EditorView } from '@codemirror/view';
import { QuickPick, toast } from '../../../ui';
import { errText } from '../../../../../shared/util';
import { formatTarget } from '../format';
import { tsFixes } from './tsClient';
import { applyTsEdits, plural, unopenedOf } from './tsEdits';

// Cmd+.'s picker under the caret: the fixes tsserver offers there; picking one applies its edits to every file.
export function QuickFix({ viewRef }: { viewRef: MutableRefObject<EditorView | null> }) {
  const target = tsFixes.use();
  if (!target || target.view !== viewRef.current) return null;
  const { view, pos, fixes } = target;
  const at = view.coordsAtPos(pos);
  const close = () => {
    tsFixes.set(null);
    view.focus();
  };
  const pick = (v: string) => {
    const fix = fixes[Number(v)];
    close();
    void applyTsEdits(fix.files, unopenedOf(fix.files), view.state.facet(formatTarget)?.chat, 'input.quickFix')
      .then((failed) => failed.length && toast(`Quick fix failed in ${failed.join(', ')}`, { tone: 'err' }))
      .catch((e) => toast(errText(e), { tone: 'err' }));
  };
  return (
    <QuickPick
      title="Quick Fix"
      anchor={at ? new DOMRect(at.left, at.top, 0, at.bottom - at.top) : undefined}
      items={fixes.map((f, i) => ({
        value: String(i),
        label: f.description,
        detail: f.files.length > 1 ? plural(f.files.length, 'file') : undefined,
      }))}
      onPick={pick}
      onClose={close}
    />
  );
}
