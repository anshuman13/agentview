import { diff } from '@codemirror/merge';
import { isolateHistory } from '@codemirror/commands';
import { type EditorState, Facet, Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { FormatReply } from '../../../../shared/protocol';
import { codeLang } from '../../../../shared/text/codeLangs';
import { api } from '../../app/store';
import { apiUrl } from '../../app/api';
import { toast } from '../../ui';

export type Edit = { from: number; to: number; insert: string };

// The file the view formats, and the chat that reads it (a file linked from another chat's transcript).
export const formatTarget = Facet.define<{ path: string; chat?: string }, { path: string; chat?: string } | null>({
  combine: (v) => v[0] ?? null,
});

// The minimal edits that turn old into next. With lines [first, last] (1-based) only the edits whose replaced text
// lies inside those lines are kept, so a selection is formatted by any formatter.
export function formatEdits(old: string, next: string, lines?: [number, number]): Edit[] {
  const edits = diff(old, next).map((c) => ({ from: c.fromA, to: c.toA, insert: next.slice(c.fromB, c.toB) }));
  if (!lines) return edits;
  const doc = Text.of(old.split('\n'));
  return edits.filter((e) => doc.lineAt(e.from).number >= lines[0] && doc.lineAt(e.to).number <= lines[1]);
}

// The lines the main selection covers; a caret means its own line, and a selection ending at a line start stops
// on the line before.
export function selectedLines(state: EditorState): [number, number] {
  const { from, to } = state.selection.main;
  const first = state.doc.lineAt(from);
  const last = state.doc.lineAt(to);
  return [first.number, to > from && to === last.from ? last.number - 1 : last.number];
}

const NAMES: Record<string, string> = {
  ts: 'TypeScript',
  tsx: 'TypeScript JSX',
  js: 'JavaScript',
  jsx: 'JavaScript JSX',
  py: 'Python',
  json: 'JSON',
  yaml: 'YAML',
  toml: 'TOML',
  sh: 'Shell Script',
  sql: 'SQL',
  go: 'Go',
  rs: 'Rust',
  kt: 'Kotlin',
  java: 'Java',
  swift: 'Swift',
  c: 'C',
  cpp: 'C++',
  cs: 'C#',
  rb: 'Ruby',
  php: 'PHP',
  html: 'HTML',
  xml: 'XML',
  css: 'CSS',
  scss: 'SCSS',
  md: 'Markdown',
};

export const languageName = (path: string) => NAMES[codeLang(path) ?? ''] ?? 'Plain Text';

async function requestFormat(path: string, text: string, chat?: string): Promise<FormatReply> {
  const url = chat ? apiUrl(`/api/format?chat=${encodeURIComponent(chat)}`) : api('/api/format');
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path, text }),
    });
    const body = (await r.json().catch(() => null)) as FormatReply | null;
    return body ?? { error: `Format failed (${r.status})` };
  } catch {
    return { error: 'The formatter could not be reached' };
  }
}

// Formats the view's file (or only the selected lines) with the project's formatter and applies it as one undo step.
// False when nothing was applied: no formatter (a toast unless quiet), an error (a toast), or typing meanwhile.
export async function formatView(view: EditorView, opts: { selection?: boolean; quiet?: boolean } = {}) {
  const target = view.state.facet(formatTarget);
  if (!target || view.state.readOnly) return false;
  const text = view.state.doc.toString();
  const reply = await requestFormat(target.path, text, target.chat);
  if ('error' in reply) {
    if (!reply.none) toast(`Format failed: ${reply.error}`);
    else if (!opts.quiet) toast(`No formatter for ${languageName(target.path)}`);
    return false;
  }
  if (view.state.doc.toString() !== text) return false;
  const changes = formatEdits(text, reply.text, opts.selection ? selectedLines(view.state) : undefined);
  if (changes.length) view.dispatch({ changes, userEvent: 'input.format', annotations: isolateHistory.of('full') });
  return true;
}

export const formatDocument = (view: EditorView) => {
  if (view.state.readOnly) return false;
  void formatView(view);
  return true;
};

export const formatSelection = (view: EditorView) => {
  if (view.state.readOnly) return false;
  void formatView(view, { selection: true });
  return true;
};
