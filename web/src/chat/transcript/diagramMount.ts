export function mountDiagramsIn(el: HTMLElement, onEdit?: (src: string) => void): () => void {
  if (!el.querySelector('.md-diagram')) return () => {};
  let live = true;
  let sweep: (() => void) | undefined;
  void import('./Diagram').then((d) => {
    if (live) sweep = d.mountDiagrams(el, onEdit);
  });
  return () => {
    live = false;
    sweep?.();
  };
}
