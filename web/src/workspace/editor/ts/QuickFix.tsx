import type { MutableRefObject } from 'react';
import type { EditorView } from '@codemirror/view';
import { QuickPick, toast } from '../../../ui';
import { errText } from '../../../../../shared/util';
import { formatTarget } from '../save/format';
import { runRefactor } from './refactor';
import { tsFixes } from './tsClient';
import { applyTsEdits, plural, unopenedOf } from './tsEdits';

// Cmd+.'s picker under the caret: the fixes tsserver offers there, then the refactors for the selection (Ctrl+Shift+R
// shows those alone), with the lint actions after the fixes; picking a fix applies its edits to every file, picking a
// refactor or action runs it.
export function QuickFix({ viewRef }: { viewRef: MutableRefObject<EditorView | null> }) {
  const target = tsFixes.use();
  if (!target || target.view !== viewRef.current) return null;
  const { view, title, pos, fixes, refactors, from, to, actions = [] } = target;
  const at = view.coordsAtPos(pos);
  const close = () => {
    tsFixes.set(null);
    view.focus();
  };
  const pick = (v: string) => {
    close();
    if (v.startsWith('a')) return actions[Number(v.slice(1))].run();
    const n = Number(v);
    if (n >= fixes.length)
      return void runRefactor(view, refactors[n - fixes.length], from, to).catch((e) =>
        toast(errText(e), { tone: 'err' }),
      );
    const fix = fixes[n];
    void applyTsEdits(fix.files, unopenedOf(fix.files), view.state.facet(formatTarget)?.chat, 'input.quickFix')
      .then((failed) => failed.length && toast(`Quick fix failed in ${failed.join(', ')}`, { tone: 'err' }))
      .catch((e) => toast(errText(e), { tone: 'err' }));
  };
  return (
    <QuickPick
      title={title}
      anchor={at ? new DOMRect(at.left, at.top, 0, at.bottom - at.top) : undefined}
      items={[
        ...fixes.map((f, i) => ({
          value: String(i),
          label: f.description,
          detail: f.files.length > 1 ? plural(f.files.length, 'file') : undefined,
        })),
        ...actions.map((a, i) => ({ value: `a${i}`, label: a.label })),
        ...refactors.map((r, i) => ({
          value: String(fixes.length + i),
          label: r.description,
          detail: fixes.length || actions.length ? 'Refactor' : undefined,
        })),
      ]}
      onPick={pick}
      onClose={close}
    />
  );
}
