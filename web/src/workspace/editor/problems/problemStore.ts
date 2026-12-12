import { EditorView } from '@codemirror/view';
import type { LintReply, TsDiagnostic, TsReply } from '../../../../../shared/protocol';
import { api, getState } from '../../../app/store';
import { createStore } from '../../../ui/hooks/createStore';
import { readText } from '../../fileApi';
import { bufferKey, getBuffer } from '../buffers';
import { activeEditorView, addEditorCommands, keyLabel, projectCounts } from '../commands';
import { formatTarget } from '../save/format';
import { jsonProblems } from './jsonLint';
import { recordNav } from '../nav/navHistory';
import { savedFiles } from '../save/saveActions';
import { getGroups, getTabs, openPreview } from '../tabs/tabStore';

export type Severity = 'error' | 'warning' | 'info';
export type Problem = {
  path: string;
  line: number;
  col: number;
  endLine: number;
  endCol: number;
  severity: Severity;
  message: string;
  source: string;
};
export type ProblemGroup = { path: string; problems: Problem[]; errors: number; warnings: number };
export type ProblemFilter = { text: string; severities: Severity[] };
export const ALL_SEVERITIES: Severity[] = ['error', 'warning', 'info'];

const byPos = (a: Problem, b: Problem) => a.line - b.line || a.col - b.col;

// The problems of each file that has any, files by path and problems by position, narrowed by the filter.
export function groupProblems(byFile: ReadonlyMap<string, Problem[]>, filter?: ProblemFilter): ProblemGroup[] {
  const text = filter?.text.trim().toLowerCase() ?? '';
  const keep = (p: Problem) =>
    (!filter || filter.severities.includes(p.severity)) &&
    (!text || `${p.message} ${p.source} ${p.path}`.toLowerCase().includes(text));
  return [...byFile.keys()]
    .sort()
    .map((path) => {
      const problems = (byFile.get(path) ?? []).filter(keep).sort(byPos);
      const count = (s: Severity) => problems.filter((p) => p.severity === s).length;
      return { path, problems, errors: count('error'), warnings: count('warning') };
    })
    .filter((g) => g.problems.length);
}

// The problem after (or before, dir -1) a caret position across all files, wrapping around at the ends.
export function nextProblem(
  groups: ProblemGroup[],
  at: { path: string; line: number; col: number },
  dir: 1 | -1,
): Problem | null {
  const all = groups.flatMap((g) => g.problems);
  if (!all.length) return null;
  const cmp = (p: Problem) => (p.path < at.path ? -1 : p.path > at.path ? 1 : p.line - at.line || p.col - at.col);
  if (dir === 1) return all.find((p) => cmp(p) > 0) ?? all[0];
  return [...all].reverse().find((p) => cmp(p) < 0) ?? all[all.length - 1];
}

// Diagnostics of every open file: the mounted editor's linter sets its own, the other tabs are fetched on demand.
const problems = createStore<ReadonlyMap<string, Problem[]>>(new Map());
export const useProblems = () => problems.use();

export function setFileProblems(path: string, list: Problem[]) {
  problems.set(new Map(problems.get()).set(path, list));
}

// The panel under the editor: open, whole project or open files only, its filter text and the severities shown.
export const problemsPanel = createStore<{ open: boolean; whole: boolean } & ProblemFilter>({
  open: false,
  whole: false,
  text: '',
  severities: ALL_SEVERITIES,
});

// Language server diagnostics of every file in the active file's tsserver or pyright project, open or not; more counts the files the
// time limit left out.
const projectProblems = createStore<{ byFile: ReadonlyMap<string, Problem[]>; running: boolean; more: number }>({
  byFile: new Map(),
  running: false,
  more: 0,
});
export const useProjectProblems = () => projectProblems.use();

// The open files' problems over the project's, which have no Biome diagnostics and may be older.
export const wholeProject = (project: ReadonlyMap<string, Problem[]>, open: ReadonlyMap<string, Problem[]>) =>
  new Map([...project, ...open]);

// The problems the panel and the status bar count show: the whole project's when its toggle is on.
export function shownProblems() {
  return problemsPanel.get().whole ? wholeProject(projectProblems.get().byFile, problems.get()) : problems.get();
}

let projectRun = 0;

export async function refreshProject() {
  const path = [getState().ui.openFile, ...openFiles()].find((p): p is string => !!p && hasServer(p));
  if (!path) return;
  const run = ++projectRun;
  projectProblems.patch({ running: true });
  const text = getBuffer(bufferKey(getState().session.id, path))?.text ?? (await readText(path).catch(() => ''));
  const r = await post<TsReply>('/api/ts', { path, text, op: 'projectDiagnostics', others: [] });
  if (run !== projectRun) return;
  const byFile = new Map<string, Problem[]>();
  for (const d of r && 'problems' in r ? r.problems : [])
    byFile.set(d.path, [...(byFile.get(d.path) ?? []), { ...d, source: diagSource(d) }]);
  projectProblems.set({ byFile, running: false, more: r && 'problems' in r ? (r.more ?? 0) : 0 });
}

export function setWholeProject(whole: boolean) {
  problemsPanel.patch({ whole });
  if (whole) void refreshProject();
}

// The status bar count follows the toggle: the project's totals while it is on.
function countProject() {
  if (!problemsPanel.get().whole) return projectCounts.set(null);
  const all = [...shownProblems().values()].flat();
  const count = (s: Severity) => all.filter((p) => p.severity === s).length;
  const now = projectCounts.get();
  const errors = count('error');
  const warnings = count('warning');
  if (now?.errors !== errors || now.warnings !== warnings) projectCounts.set({ errors, warnings });
}
problemsPanel.subscribe(countProject);
problems.subscribe(countProject);
projectProblems.subscribe(countProject);
savedFiles.subscribe(() => {
  if (problemsPanel.get().whole) void refreshProject();
});

const openFiles = () => [...new Set([...getTabs().files, ...getGroups().other.tabs.files])];
const isLintable = (path: string) => /\.([cm]?[jt]sx?|jsonc?|css|pyi?)$/.test(path);
const isTs = (path: string) => /\.[cm]?[jt]sx?$/.test(path);
const hasServer = (path: string) => isTs(path) || /\.pyi?$/.test(path);

// A language server diagnostic's Problems source: "ts(2322)" or "pyright reportAttributeAccessIssue".
export const diagSource = (d: TsDiagnostic) => (d.rule ? `pyright ${d.rule}` : `ts(${d.code})`);

// The /api/lint reply as problems: source "biome <rule>", "eslint <rule>" or "ruff <code>".
export const lintProblems = (path: string, r: LintReply | null): Problem[] =>
  (r && 'diagnostics' in r ? r.diagnostics : []).map((d) => ({ ...d, path, source: `${d.tool ?? 'biome'} ${d.rule}` }));

async function post<T>(path: string, body: object): Promise<T | null> {
  try {
    const r = await fetch(api(path), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return r.ok ? ((await r.json()) as T) : null;
  } catch {
    return null;
  }
}

async function fetchProblems(path: string) {
  const text = getBuffer(bufferKey(getState().session.id, path))?.text ?? (await readText(path).catch(() => null));
  if (text === null) return;
  const [ts, lint] = await Promise.all([
    hasServer(path) ? post<TsReply>('/api/ts', { path, text, op: 'diagnostics', others: [] }) : null,
    post<LintReply>('/api/lint', { path, text }),
  ]);
  const list: Problem[] = (ts && 'diagnostics' in ts ? ts.diagnostics : []).map((d) => ({
    ...d,
    path,
    source: diagSource(d),
  }));
  setFileProblems(path, [...list, ...jsonProblems(path, text), ...lintProblems(path, lint)]);
}

// Fetches the open tabs not yet known and drops files no longer open.
export async function refreshProblems() {
  const open = openFiles();
  const known = problems.get();
  const kept = new Map([...known].filter(([p]) => open.includes(p)));
  if (kept.size !== known.size) problems.set(kept);
  await Promise.all(open.filter((p) => !kept.has(p) && isLintable(p)).map(fetchProblems));
}

export function openProblems() {
  problemsPanel.set({ ...problemsPanel.get(), open: true });
  void refreshProblems();
}

export function toggleProblems() {
  if (problemsPanel.get().open) problemsPanel.set({ ...problemsPanel.get(), open: false });
  else openProblems();
}

// Moves the caret to a problem in the shown file, or opens its file at the problem's line.
export function showProblem(p: Problem, view = activeEditorView()) {
  const target = view?.state.facet(formatTarget);
  if (view && target?.path === p.path) {
    recordNav();
    const l = view.state.doc.line(Math.min(Math.max(p.line, 1), view.state.doc.lines));
    const pos = Math.min(l.from + p.col - 1, l.to);
    view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
    view.focus();
  } else openPreview(p.path, { openLine: p.line });
}

// F8 / Shift+F8: the next problem in this file, then on into the next open file that has one.
export function stepProblem(view: EditorView, dir: 1 | -1) {
  const path = view.state.facet(formatTarget)?.path;
  if (!path) return false;
  void refreshProblems();
  const head = view.state.selection.main.head;
  const line = view.state.doc.lineAt(head);
  const p = nextProblem(groupProblems(shownProblems()), { path, line: line.number, col: head - line.from + 1 }, dir);
  if (p) showProblem(p, view);
  return true;
}

export const nextProblemCmd = (view: EditorView) => stepProblem(view, 1);
export const prevProblemCmd = (view: EditorView) => stepProblem(view, -1);

// ⇧⌘M in the editor or a panel under it (elsewhere it opens the composer's permission mode).
export function startProblems() {
  window.addEventListener('keydown', (e) => {
    if (!(e.metaKey || e.ctrlKey) || !e.shiftKey || e.altKey || e.code !== 'KeyM') return;
    if (!(e.target as Element | null)?.closest?.('.cm-editor, .cd-refs')) return;
    e.preventDefault();
    toggleProblems();
  });
}

addEditorCommands([
  {
    id: 'editor:problems',
    label: 'View: Toggle Problems',
    key: keyLabel('Mod-Shift-m'),
    run: () => {
      toggleProblems();
      return true;
    },
  },
]);
