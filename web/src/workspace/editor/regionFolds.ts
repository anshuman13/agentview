import { foldService } from '@codemirror/language';
import type { Text } from '@codemirror/state';

const START = /^\s*(?:\/\/|\/\*|#|<!--)\s*#?region\b/;
const END = /^\s*(?:\/\/|\/\*|#|<!--)\s*#?endregion\b/;
const MAX_SCAN = 10_000;

// The line of the #endregion that closes the #region on line n, nested regions counted.
export function regionEnd(doc: Text, n: number): number | null {
  if (!START.test(doc.line(n).text)) return null;
  let depth = 1;
  for (let i = n + 1; i <= Math.min(doc.lines, n + MAX_SCAN); i++) {
    const text = doc.line(i).text;
    if (START.test(text)) depth++;
    else if (END.test(text) && --depth === 0) return i;
  }
  return null;
}

// `// #region` to `// #endregion` (`#region` in Python and Shell, `<!-- #region -->` in Markdown) folds as a block.
export const regionFolds = foldService.of((state, lineStart) => {
  const line = state.doc.lineAt(lineStart);
  const end = regionEnd(state.doc, line.number);
  return end == null ? null : { from: line.to, to: state.doc.line(end).to };
});
