import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import { type EditorView, hoverTooltip } from '@codemirror/view';
import { builtinSchema } from '../../../../../shared/workspace/configSchemas';
import {
  describe,
  keySuggestions,
  locate,
  type Schema,
  validateJson,
  valueSuggestions,
} from '../../../../../shared/workspace/jsonSchema';
import { api } from '../../../app/store';
import type { Problem } from '../problems/problemStore';
import { isJson } from '../problems/jsonLint';
import { formatTarget } from '../save/format';

const fetched = new Map<string, { at: number; schema: Promise<Schema | null> }>();

// The schema a file names in $schema (read from the repo by the server), else the built-in one for its name.
export async function schemaFor(path: string, text: string): Promise<Schema | null> {
  const ref = /"\$schema"\s*:\s*"([^"]+)"/.exec(text)?.[1];
  if (!ref || /^[a-z]+:/i.test(ref)) return builtinSchema(path);
  const key = `${path}\n${ref}`;
  const hit = fetched.get(key);
  if (hit && Date.now() - hit.at < 30_000) return hit.schema;
  const schema = fetch(api(`/api/json-schema?path=${encodeURIComponent(path)}&ref=${encodeURIComponent(ref)}`))
    .then((r) => (r.ok ? r.json() : { schema: null }))
    .then((r: { schema: Schema | null }) => r.schema)
    .catch(() => null);
  fetched.set(key, { at: Date.now(), schema });
  return schema;
}

const pathOf = (view: EditorView) => view.state.facet(formatTarget)?.path ?? '';

async function completions(context: CompletionContext): Promise<CompletionResult | null> {
  const typed = context.matchBefore(/"(?:\\.|[^"\\\n])*$|[\w-]*$/);
  if (!typed || (!typed.text && !context.explicit)) return null;
  const text = context.state.doc.toString();
  const schema = await schemaFor(pathOf(context.view as EditorView), text);
  if (!schema) return null;
  const at = locate(text, typed.from);
  const start = typed.from;
  const quoted = typed.text.startsWith('"');
  // Replaces the typed word and the closing quote the editor added after the caret.
  const insert = (view: EditorView, text: string) => {
    const head = view.state.selection.main.head;
    const to = head + (quoted && view.state.sliceDoc(head, head + 1) === '"' ? 1 : 0);
    view.dispatch({ changes: { from: start, to, insert: text }, selection: { anchor: start + text.length } });
  };
  let options: Completion[];
  if (at.at === 'key')
    options = keySuggestions(schema, at.path, at.keys).map((k) => ({
      label: k.key,
      type: 'property',
      detail: k.type,
      info: k.description || undefined,
      apply: (view) => insert(view, `"${k.key}": `),
    }));
  else
    options = valueSuggestions(schema, at.path).map((v) => ({
      label: typeof v === 'string' ? v : JSON.stringify(v),
      type: 'enum',
      apply: (view) => insert(view, JSON.stringify(v)),
    }));
  return options.length ? { from: start + (quoted ? 1 : 0), options } : null;
}

function hoverDom(key: string, doc: string) {
  const dom = document.createElement('div');
  dom.className = 'cd-ts-hover';
  dom.appendChild(document.createElement('pre')).textContent = key;
  dom.appendChild(document.createElement('p')).textContent = doc;
  return dom;
}

const hover = hoverTooltip(async (view, pos) => {
  const line = view.state.doc.lineAt(pos);
  for (const m of line.text.matchAll(/"(?:\\.|[^"\\])*"(?=\s*:)/g)) {
    const from = line.from + (m.index ?? 0);
    const to = from + m[0].length;
    if (pos < from || pos > to) continue;
    const text = view.state.doc.toString();
    const schema = await schemaFor(pathOf(view), text);
    if (!schema) return null;
    const at = locate(text, from);
    const doc = describe(schema, [...at.path, JSON.parse(m[0])]);
    return doc ? { pos: from, end: to, create: () => ({ dom: hoverDom(m[0], doc) }) } : null;
  }
  return null;
});

// Unknown keys, wrong types and values outside an enum, by the file's schema.
export async function jsonSchemaProblems(path: string, text: string): Promise<Problem[]> {
  if (!isJson(path)) return [];
  const schema = await schemaFor(path, text);
  if (!schema) return [];
  const doc = EditorState.create({ doc: text }).doc;
  const at = (pos: number) => {
    const line = doc.lineAt(pos);
    return { line: line.number, col: pos - line.from + 1 };
  };
  return validateJson(schema, text).map((i) => {
    const from = at(i.from);
    const to = at(i.to);
    return {
      path,
      line: from.line,
      col: from.col,
      endLine: to.line,
      endCol: to.col,
      severity: 'warning',
      message: i.message,
      source: 'json',
    };
  });
}

// JSON files with a $schema in the repo, package.json and tsconfig*.json: key and value completions with
// descriptions, and hover on keys.
export const jsonSchemaFeatures = (path: string) =>
  isJson(path) ? [EditorState.languageData.of(() => [{ autocomplete: completions }]), hover] : [];
