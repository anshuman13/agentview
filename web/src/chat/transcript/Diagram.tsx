import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { copyText } from '../../codex/view';
import { useThemeName, type Theme } from '../../app/theme';
import { diagramKey, firstLine } from './diagramLogic';
import '../../styles/features/diagram.css';

type Result = { svg: string } | { error: string };

const cache = new Map<string, Result>();
let mermaid: Promise<typeof import('mermaid').default> | undefined;
let queue: Promise<unknown> = Promise.resolve();
let seq = 0;

function renderDiagram(src: string, theme: Theme): Promise<Result> {
  const key = diagramKey(src, theme);
  const hit = cache.get(key);
  if (hit) return Promise.resolve(hit);
  const run = queue.then(async (): Promise<Result> => {
    const id = `mmd-${++seq}`;
    try {
      const m = await (mermaid ??= import('mermaid').then((x) => x.default));
      m.initialize({ startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true, theme: theme === 'dark' ? 'dark' : 'default' });
      return { svg: (await m.render(id, src)).svg };
    } catch (e) {
      document.getElementById(`d${id}`)?.remove();
      return { error: firstLine(e) };
    }
  });
  queue = run;
  return run.then((r) => (cache.set(key, r), r));
}

export function useDiagram(src: string) {
  const theme = useThemeName();
  const [last, setLast] = useState<Result | null>(null);
  useEffect(() => {
    let live = true;
    void renderDiagram(src, theme).then((x) => live && setLast(x));
    return () => {
      live = false;
    };
  }, [src, theme]);
  return cache.get(diagramKey(src, theme)) ?? last;
}

export function DiagramSvg({ svg }: { svg: string }) {
  const box = useRef<HTMLDivElement>(null);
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
    <div className="md-code md-dia" onClick={(e) => e.stopPropagation()}>
      <div className="md-acts">
        {onEdit && <button className="md-copy" onClick={() => onEdit(src)}>Edit</button>}
        {!error && <button className="md-copy" aria-pressed={source} onClick={() => setSource(!source)}>Source</button>}
        <button className="md-copy" onClick={() => copyText(src, 'Diagram copied')}>Copy</button>
      </div>
      {svg !== null || !r ? <DiagramSvg svg={svg ?? ''} /> : <pre><code>{src}</code></pre>}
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
    const close = () => queueMicrotask(() => {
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
  return () => queueMicrotask(() => {
    for (const d of found) {
      if (d.isConnected) continue;
      roots.get(d)?.unmount();
      roots.delete(d);
    }
  });
}
