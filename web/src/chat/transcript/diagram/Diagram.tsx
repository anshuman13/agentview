import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CopyButton, Pressable } from '../../../ui';
import { useThemeName } from '../../../app/theme';
import { diagramKey } from './diagramLogic';
import { cachedDiagram, renderDiagram, type DiagramResult } from './renderDiagram';
import '../../../styles/features/diagram.css';

export function useDiagram(src: string) {
  const theme = useThemeName();
  const [last, setLast] = useState<DiagramResult | null>(null);
  useEffect(() => {
    let live = true;
    void renderDiagram(src, theme).then((x) => live && setLast(x));
    return () => {
      live = false;
    };
  }, [src, theme]);
  return cachedDiagram(diagramKey(src, theme)) ?? last;
}

export function DiagramSvg({ svg }: { svg: string }) {
  const box = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: svg is the trigger: new markup is sized again
  useLayoutEffect(() => {
    const el = box.current?.querySelector('svg');
    if (el?.style.maxWidth) {
      el.style.width = el.style.maxWidth;
      el.style.maxWidth = 'none';
    }
  }, [svg]);
  return <div ref={box} className="md-dia-svg" dangerouslySetInnerHTML={{ __html: svg }} />;
}

export function Diagram({ src, onEdit }: { src: string; onEdit?: (src: string) => void }) {
  const r = useDiagram(src);
  const [source, setSource] = useState(false);
  const error = r && 'error' in r ? r.error : null;
  const svg = r && 'svg' in r && !source ? r.svg : null;
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: only stops clicks reaching the message link handler; the actions inside are buttons
    <div className="md-code md-dia" onClick={(e) => e.stopPropagation()}>
      <div className="md-acts">
        {onEdit && (
          <Pressable className="md-copy" onClick={() => onEdit(src)}>
            Edit
          </Pressable>
        )}
        {!error && (
          <Pressable className="md-copy" aria-pressed={source} onClick={() => setSource(!source)}>
            Source
          </Pressable>
        )}
        <CopyButton className="md-copy" text={src} label="Copy diagram source" />
      </div>
      {svg !== null || !r ? (
        <DiagramSvg svg={svg ?? ''} />
      ) : (
        <pre>
          <code>{src}</code>
        </pre>
      )}
      {error && <div className="md-dia-err">{error}</div>}
    </div>
  );
}

// The editor brings CodeMirror, so it loads on the first Edit and mounts in its own root.
export function editDiagram(src: string) {
  void import('./DiagramEditor').then(({ DiagramEditor }) => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const close = () =>
      queueMicrotask(() => {
        root.unmount();
        host.remove();
      });
    root.render(<DiagramEditor src={src} onClose={close} />);
  });
}

const roots = new WeakMap<Element, Root>();

export function mountDiagrams(el: HTMLElement, edit: boolean) {
  const found = [...el.querySelectorAll<HTMLElement>('.md-diagram')];
  for (const d of found) {
    if (roots.has(d)) continue;
    const root = createRoot(d);
    roots.set(d, root);
    root.render(<Diagram src={d.dataset.src ?? ''} onEdit={edit ? editDiagram : undefined} />);
  }
  return () =>
    queueMicrotask(() => {
      for (const d of found) {
        if (d.isConnected) continue;
        roots.get(d)?.unmount();
        roots.delete(d);
      }
    });
}
