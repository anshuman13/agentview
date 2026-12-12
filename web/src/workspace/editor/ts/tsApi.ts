import { ChangeSet, Text } from '@codemirror/state';
import type {
  LintDiagnostic,
  LintReply,
  LintRuleReply,
  TsCallLoc,
  TsCompletionEntry,
  TsFileEdits,
  TsOp,
  TsPaste,
  TsRefactorPick,
  TsReply,
} from '../../../../../shared/protocol';
import { api, getState } from '../../../app/store';
import { apiUrl } from '../../../app/api';
import { buffersOf } from '../buffers';
import { languageLoading } from '../commands';

// A file the editor asks about, and the chat it is read through (fileChat).
export type FileTarget = { path: string; chat?: string };

export const isTsFile = (path: string) => /\.[cm]?[jt]sx?$/.test(path);
export const isPyFile = (path: string) => /\.pyi?$/.test(path);
// TypeScript and JavaScript files go to tsserver, Python files to the project's pyright, both through /api/ts.
export const hasLanguageServer = (path: string) => isTsFile(path) || isPyFile(path);

// The offset of a 1-based line and column, clamped to the document.
export function offsetOf(doc: Text, line: number, col: number) {
  const l = doc.line(Math.min(Math.max(line, 1), doc.lines));
  return Math.min(l.from + Math.max(col, 1) - 1, l.to);
}

export const changesOf = (doc: Text, f: TsFileEdits) =>
  ChangeSet.of(
    f.edits.map((e) => ({
      from: offsetOf(doc, e.line, e.col),
      to: offsetOf(doc, e.endLine, e.endCol),
      insert: e.insert,
    })),
    doc.length,
  );

export const applyFileEdits = (text: string, f: TsFileEdits) => {
  const doc = Text.of(text.split('\n'));
  return changesOf(doc, f).apply(doc).toString();
};

// The unsaved text of the other files of the same language read through the same chat, so cross-file answers match it.
const otherBuffers = (path: string, chat?: string) =>
  buffersOf(getState().session.id)
    .filter(
      (b) => b.path !== path && b.from === chat && isPyFile(b.path) === isPyFile(path) && hasLanguageServer(b.path),
    )
    .map((b) => ({ path: b.path, text: b.text }));

const routeUrl = (route: string, chat?: string) =>
  chat ? apiUrl(`${route}?chat=${encodeURIComponent(chat)}`) : api(route);

async function post<T>(url: string, body: unknown): Promise<T | null> {
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return r.ok ? ((await r.json()) as T) : null;
  } catch {
    return null;
  }
}

// tsserver's or pyright's answer for the text of a TS or Python file, or null for other files or when the server is unreachable.
export function requestTsText(
  target: FileTarget,
  op: TsOp,
  text: string,
  extra: {
    pos?: number;
    end?: number;
    entry?: TsCompletionEntry;
    name?: string;
    item?: TsCallLoc;
    refactor?: TsRefactorPick;
    paste?: TsPaste;
  } = {},
): Promise<TsReply | null> {
  if (!hasLanguageServer(target.path)) return Promise.resolve(null);
  const others = otherBuffers(target.path, target.chat);
  const reply = post<TsReply>(routeUrl('/api/ts', target.chat), { path: target.path, text, op, ...extra, others });
  return op === 'restart' ? reply.then(cooled(isPyFile(target.path))) : tracked(isPyFile(target.path), reply);
}

// Whether a language server is starting or loading its project, for the status bar spinner: a request before the
// first answer, or after a restart, counts after 200 ms, any other after 1.5 s (a server the cap stopped restarts).
type Lang = 'ts' | 'py';
const warm: Record<Lang, boolean> = { ts: false, py: false };
const slow: Record<Lang, number> = { ts: 0, py: 0 };

const cooled = (py: boolean) => (r: TsReply | null) => {
  warm[py ? 'py' : 'ts'] = false;
  return r;
};

function tracked(py: boolean, reply: Promise<TsReply | null>) {
  const lang: Lang = py ? 'py' : 'ts';
  let counted = false;
  const timer = setTimeout(
    () => {
      counted = true;
      slow[lang]++;
      languageLoading.patch({ [lang]: true });
    },
    warm[lang] ? 1500 : 200,
  );
  return reply.finally(() => {
    clearTimeout(timer);
    void reply.then((r) => {
      if (r) warm[lang] = true;
    });
    if (counted && !--slow[lang]) languageLoading.patch({ [lang]: false });
  });
}

// The project's Biome diagnostics and safe fixes for the text, or null when the server is unreachable.
export const requestLintText = (target: FileTarget, text: string) =>
  post<LintReply>(routeUrl('/api/lint', target.chat), { path: target.path, text });

// One lint diagnostic's own fix, or its disable comment, applied to the text.
export const requestLintRule = (
  target: FileTarget,
  text: string,
  action: 'fix' | 'disable',
  diagnostic: LintDiagnostic,
) => post<LintRuleReply>(routeUrl('/api/lint-rule', target.chat), { path: target.path, text, action, diagnostic });
