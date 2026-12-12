import { diff } from '@codemirror/merge';
import { isolateHistory } from '@codemirror/commands';
import { type EditorState, Facet, Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { FormatReply, FormatterInfo } from '../../../../../shared/protocol';
import { api } from '../../../app/store';
import { apiUrl } from '../../../app/api';
import { toast } from '../../../ui';
import { createStore } from '../../../ui/hooks/createStore';
import { save, stored } from '../../../ui/util';
import { languageName } from '../commands';
import { projectConfig } from '../config/projectConfig';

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

// Configure Default Formatter...: a formatter id per language, per browser; the project's editor.defaultFormatter wins.
const DEFAULTS = 'agentview.defaultFormatter';
export const defaultFormatter = (path: string): string | undefined =>
  projectConfig(path).defaultFormatter ?? stored<Record<string, string>>(DEFAULTS, {})[languageName(path)];
export function setDefaultFormatter(path: string, id: string) {
  save(DEFAULTS, { ...stored<Record<string, string>>(DEFAULTS, {}), [languageName(path)]: id });
}

const postFormat = (body: object, chat?: string) =>
  fetch(chat ? apiUrl(`/api/format?chat=${encodeURIComponent(chat)}`) : api('/api/format'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

// Formats with formatter, else the language's default formatter, else the server's first pick.
export async function requestFormat(
  path: string,
  text: string,
  chat?: string,
  formatter?: string,
): Promise<FormatReply> {
  try {
    const r = await postFormat({ path, text, formatter: formatter ?? defaultFormatter(path) }, chat);
    const body = (await r.json().catch(() => null)) as FormatReply | null;
    return body ?? { error: `Format failed (${r.status})` };
  } catch {
    return { error: 'The formatter could not be reached' };
  }
}

export async function listFormatters(path: string, chat?: string): Promise<FormatterInfo[]> {
  try {
    const body = (await (await postFormat({ path, list: true }, chat)).json()) as { formatters?: FormatterInfo[] };
    return body.formatters ?? [];
  } catch {
    return [];
  }
}

// Format Document With... and Configure Default Formatter...'s open quick pick.
export const formatterPick = createStore<{ view: EditorView; step: 'with' | 'default' } | null>(null);

// Formats the view's file (or only the selected lines) with the project's formatter and applies it as one undo step.
// False when nothing was applied: no formatter (a toast unless quiet), an error (a toast), or typing meanwhile.
export async function formatView(
  view: EditorView,
  opts: { selection?: boolean; quiet?: boolean; formatter?: string } = {},
) {
  const target = view.state.facet(formatTarget);
  if (!target || view.state.readOnly) return false;
  const text = view.state.doc.toString();
  const reply = await requestFormat(target.path, text, target.chat, opts.formatter);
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

export const formatWith = (view: EditorView) => {
  if (view.state.readOnly || !view.state.facet(formatTarget)) return false;
  formatterPick.set({ view, step: 'with' });
  return true;
};

export const configureFormatter = (view: EditorView) => {
  if (!view.state.facet(formatTarget)) return false;
  formatterPick.set({ view, step: 'default' });
  return true;
};
