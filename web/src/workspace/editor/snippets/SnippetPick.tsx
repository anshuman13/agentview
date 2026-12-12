import { type MutableRefObject, useEffect, useState } from 'react';
import type { EditorView } from '@codemirror/view';
import type { ProjectSnippet } from '../../../../../shared/protocol';
import { QuickPick } from '../../../ui';
import { formatTarget } from '../save/format';
import { applySnippet, fileSnippets, snippetPick } from './snippets';

// Snippets: Insert Snippet: the file's snippets by name; picking one replaces the selection with it.
export function SnippetPick({ viewRef }: { viewRef: MutableRefObject<EditorView | null> }) {
  const view = snippetPick.use();
  const [list, setList] = useState<ProjectSnippet[] | null>(null);
  const shown = view && view === viewRef.current ? view : null;
  useEffect(() => {
    setList(null);
    const target = shown?.state.facet(formatTarget);
    if (target) void fileSnippets(target).then(setList);
  }, [shown]);
  if (!shown || !list) return null;
  const close = () => {
    snippetPick.set(null);
    shown.focus();
  };
  return (
    <QuickPick
      title="Insert Snippet"
      items={list.map((s, i) => ({ value: String(i), label: s.name, detail: s.prefix.join(', ') }))}
      onPick={(v) => {
        const { from, to } = shown.state.selection.main;
        close();
        applySnippet(shown, list[Number(v)].body, from, to);
      }}
      onClose={close}
    />
  );
}
