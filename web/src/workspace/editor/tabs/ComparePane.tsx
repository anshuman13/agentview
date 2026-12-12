import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import type { EditorView } from '@codemirror/view';
import { useStore } from '../../../app/store';
import { EmptyState, IconButton } from '../../../ui';
import { FILES_CHANGED, fileRequest } from '../../fileApi';
import { bufferKey, useBufferText } from '../buffers';
import { compareSides, tabTitle } from './tabs';
import { closeFiles, swapCompare } from './tabStore';
import { previewOf } from '../../files/searchReplace';

const Editor = lazy(() => import('../../Editor').then((m) => ({ default: m.Editor })));

// One side of the compare: the file on disk, or its unsaved text when it has some.
function useSide(path: string) {
  const chat = useStore((s) => s.session.id);
  const unsaved = useBufferText(bufferKey(chat, path));
  const [disk, setDisk] = useState<{ path: string; text: string; error?: string } | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const again = () => setTick((n) => n + 1);
    window.addEventListener(FILES_CHANGED, again);
    return () => window.removeEventListener(FILES_CHANGED, again);
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: tick reads the file again after a change on disk
  useEffect(() => {
    let live = true;
    fileRequest(path)
      .then((r) => r.json())
      .then(
        (d: { content?: string; error?: string }) => live && setDisk({ path, text: d.content ?? '', error: d.error }),
      )
      .catch(() => live && setDisk({ path, text: '', error: 'The file could not be loaded' }));
    return () => {
      live = false;
    };
  }, [path, tick]);
  if (disk?.path !== path) return null;
  return { text: unsaved ?? disk.text, error: disk.error };
}

// Compare Files: the left file against the right one in the split diff, read-only; Esc closes it.
export function ComparePane({ path, focused }: { path: string; focused: boolean }) {
  const [a, b] = compareSides(path);
  const left = useSide(a);
  // A Search replace preview: the right side is the left file with the replace applied.
  const preview = previewOf(b);
  const right = useSide(preview ? a : b);
  const viewRef = useRef<EditorView | null>(null);
  const before = left?.text;
  const after = right ? (preview ? preview(right.text) : right.text) : undefined;
  const file = useMemo(
    () =>
      before !== undefined && after !== undefined ? { path: preview ? a : b, original: before, content: after } : null,
    [a, b, preview, before, after],
  );

  useEffect(() => {
    if (!focused) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[role="dialog"], [role="menu"]')) return;
      e.preventDefault();
      closeFiles([path]);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focused, path]);

  const error = left?.error ?? right?.error;
  return (
    <div className="cd-pane cd-compare">
      <div className="cd-bar">
        <span className="cd-compare-name">{tabTitle(path)}</span>
        <div className="cd-actions">
          <IconButton toolbar icon="arrow-swap" label="Swap Sides" onClick={() => swapCompare(path)} />
        </div>
      </div>
      {error && <EmptyState look="line" title={error} />}
      {file && !error && (
        <Suspense fallback={null}>
          <Editor file={file} diff readOnly split wrap={false} changesOnly={false} viewRef={viewRef} />
        </Suspense>
      )}
    </div>
  );
}
