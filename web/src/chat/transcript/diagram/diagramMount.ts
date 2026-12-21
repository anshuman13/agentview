export function mountDiagramsIn(el: HTMLElement, edit = false): () => void {
  if (!el.querySelector('.md-diagram'))
    return () => {
      // No diagram was mounted, so nothing to unmount.
    };
  let live = true;
  let sweep: (() => void) | undefined;
  void import('./Diagram').then((d) => {
    if (live) sweep = d.mountDiagrams(el, edit);
  });
  return () => {
    live = false;
    sweep?.();
  };
}
