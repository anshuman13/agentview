import { type MutableRefObject, useEffect, useState } from 'react';
import type { EditorView } from '@codemirror/view';
import type { FormatterInfo } from '../../../../../shared/protocol';
import { QuickPick, toast } from '../../../ui';
import { languageName } from '../commands';
import {
  defaultFormatter,
  formatTarget,
  formatterPick,
  formatView,
  listFormatters,
  setDefaultFormatter,
} from './format';

const CONFIGURE = '\n configure';

// Format Document With...: the file's formatters (the default one marked) and Configure Default Formatter..., which
// lists them again and stores the pick for the file's language.
export function FormatterPick({ viewRef }: { viewRef: MutableRefObject<EditorView | null> }) {
  const pick = formatterPick.use();
  const [list, setList] = useState<FormatterInfo[] | null>(null);
  const shown = pick && pick.view === viewRef.current ? pick : null;
  const view = shown?.view;
  useEffect(() => {
    setList(null);
    const target = view?.state.facet(formatTarget);
    if (!target) return;
    void listFormatters(target.path, target.chat).then((l) => {
      if (l.length) setList(l);
      else {
        formatterPick.set(null);
        toast(`No formatter for ${languageName(target.path)}`);
      }
    });
  }, [view]);
  if (!shown || !view || !list) return null;
  const path = view.state.facet(formatTarget)?.path ?? '';
  const current = defaultFormatter(path) ?? list[0].id;
  const close = () => {
    formatterPick.set(null);
    view.focus();
  };
  const items = list.map((f) => ({
    value: f.id,
    label: f.label,
    detail: f.id === current ? `${f.detail} (default)` : f.detail,
  }));
  if (shown.step === 'with') items.push({ value: CONFIGURE, label: 'Configure Default Formatter...', detail: '' });
  return (
    <QuickPick
      key={shown.step}
      title={
        shown.step === 'with' ? 'Select a formatter' : `Select a default formatter for ${languageName(path)} files`
      }
      current={current}
      items={items}
      onPick={(v) => {
        if (v === CONFIGURE) return formatterPick.set({ view, step: 'default' });
        if (shown.step === 'default') setDefaultFormatter(path, v);
        close();
        if (shown.step === 'with') void formatView(view, { formatter: v });
      }}
      onClose={close}
    />
  );
}
