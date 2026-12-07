import type { Theme } from '../../../app/theme';
import { diagramKey, firstLine } from './diagramLogic';

// Mermaid setup shared by chat diagrams and the phone's diagram.html.
export type DiagramResult = { svg: string } | { error: string };

const cache = new Map<string, DiagramResult>();
let mermaid: Promise<typeof import('mermaid').default> | undefined;
let queue: Promise<unknown> = Promise.resolve();
let seq = 0;

export const cachedDiagram = (key: string) => cache.get(key);

export function renderDiagram(src: string, theme: Theme): Promise<DiagramResult> {
  const key = diagramKey(src, theme);
  const hit = cache.get(key);
  if (hit) return Promise.resolve(hit);
  const run = queue.then(async (): Promise<DiagramResult> => {
    const id = `mmd-${++seq}`;
    try {
      mermaid ??= import('mermaid').then((x) => x.default);
      const m = await mermaid;
      m.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        suppressErrorRendering: true,
        theme: theme === 'dark' ? 'dark' : 'default',
      });
      return { svg: (await m.render(id, src)).svg };
    } catch (e) {
      document.getElementById(`d${id}`)?.remove();
      return { error: firstLine(e) };
    }
  });
  queue = run;
  return run.then((r) => {
    cache.set(key, r);
    return r;
  });
}
