import { type EditorView, layer, RectangleMarker } from '@codemirror/view';

// "80, 120" to [80, 120]; anything that is not a positive whole number is dropped.
export function parseRulers(text: string): number[] {
  return text
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0);
}

// Thin vertical lines at the given columns, measured in the code font's character width (code.css .cd-ruler).
export function rulers(columns: number[]) {
  if (!columns.length) return [];
  return layer({
    above: false,
    class: 'cd-rulers',
    markers(view: EditorView) {
      const start = view.coordsAtPos(view.lineBlockAt(view.viewport.from).from);
      if (!start) return [];
      const rect = view.scrollDOM.getBoundingClientRect();
      const base = rect.left - view.scrollDOM.scrollLeft;
      const height = Math.max(view.contentHeight, view.scrollDOM.clientHeight);
      return columns.map(
        (col) => new RectangleMarker('cd-ruler', start.left - base + col * view.defaultCharacterWidth, 0, null, height),
      );
    },
    update: (u) => u.geometryChanged || u.viewportChanged,
  });
}
