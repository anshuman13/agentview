import { jsonLanguage, jsonParseLinter } from '@codemirror/lang-json';
import { EditorState, type Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';

export const isJson = (path: string) => /\.jsonc?$/.test(path);

// JSON files whose tools read comments and trailing commas.
export const isJsonc = (path: string) =>
  /\.jsonc$/.test(path) || /(^|\/)(tsconfig[^/]*|biome)\.json$/.test(path) || /(^|\/)\.vscode\/[^/]+\.json$/.test(path);

// The text with comments and trailing commas turned into spaces, so offsets stay the same.
const COMMENT = String.raw`\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`;
const JSONC_EXTRAS = new RegExp(String.raw`"(?:\\.|[^"\\])*"|${COMMENT}|,(?=(?:\s|${COMMENT})*[}\]])`, 'g');

export const blankJsonc = (text: string) =>
  text.replace(JSONC_EXTRAS, (m) => (m.startsWith('"') ? m : m.replace(/[^\n]/g, ' ')));

// WebKit's JSON.parse names no position: the parser's first error node stands in for it.
function treeError(text: string) {
  let at = -1;
  jsonLanguage.parser.parse(text).iterate({
    enter: (n) => {
      if (at < 0 && n.type.isError) at = n.from;
      return at < 0;
    },
  });
  return at;
}

function lineCol(doc: Text, pos: number) {
  const line = doc.lineAt(pos);
  return { line: line.number, col: pos - line.from + 1 };
}

// The parse error of a JSON or JSONC file, as a problem with source json.
export function jsonProblems(path: string, text: string) {
  if (!isJson(path) || !text.trim()) return [];
  const doc = EditorState.create({ doc: isJsonc(path) ? blankJsonc(text) : text }).doc;
  const found = jsonParseLinter()({ state: { doc } } as EditorView);
  return found.map((d) => {
    const pos = d.from === 0 && !/position|line \d/.test(d.message) ? Math.max(treeError(doc.toString()), 0) : d.from;
    const at = lineCol(doc, pos);
    const token =
      doc
        .lineAt(pos)
        .text.slice(at.col - 1)
        .match(/^\S+/)?.[0].length ?? 0;
    return {
      path,
      ...at,
      endLine: at.line,
      endCol: at.col + token,
      severity: 'error' as const,
      message: d.message,
      source: 'json',
    };
  });
}
