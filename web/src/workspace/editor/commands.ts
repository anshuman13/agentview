import type { EditorView } from '@codemirror/view';
import type { Encoding } from '../../../../shared/protocol';
import { codeLang } from '../../../../shared/text/codeLangs';
import { createStore } from '../../ui/hooks/createStore';
import { keyOverrides } from './keys/keybindings';

// Kept free of CodeMirror code so the palette can import it: keymap.ts builds the list, Editor.tsx publishes it.
export type EditorCommand = { id: string; label: string; key: string; run: (view: EditorView) => boolean };

const MODS: Record<string, string> = { Mod: '⌘', Alt: '⌥', Shift: '⇧', Ctrl: '⌃' };
const NAMES: Record<string, string> = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Enter: '↩' };

// CodeMirror's 'Mod-Shift-k' as the palette shows it, '⇧⌘K'; a chord keeps its space ('⌘K ⌘0').
export function keyLabel(key: string): string {
  return key
    .split(' ')
    .map((stroke) => {
      const parts = stroke.split(/-(?!$)/);
      const name = parts.pop() ?? '';
      const mods = ['Ctrl', 'Alt', 'Shift', 'Mod'].filter((m) => parts.includes(m)).map((m) => MODS[m]);
      return mods.join('') + (NAMES[name] ?? name.toUpperCase());
    })
    .join(' ');
}

let active: { view: EditorView; commands: EditorCommand[] } | null = null;
// Commands other editor modules add (blame), listed after the editor's own while a file is shown.
const extra: EditorCommand[] = [];
export const addEditorCommands = (list: EditorCommand[]) => void extra.push(...list);
const commandsOf = () => (active ? [...active.commands, ...extra] : []);

// The editable file view while it is mounted; clearing passes the view so a newer one is not dropped.
export function setActiveEditor(view: EditorView, commands: EditorCommand[]) {
  active = { view, commands };
}
export const activeEditorView = () => active?.view ?? null;
export function clearActiveEditor(view: EditorView) {
  if (active?.view === view) active = null;
}

// The palette rows: the editor's commands while a file is shown, none otherwise, with changed keys swapped in.
export const activeEditorCommands = () => {
  const overrides = keyOverrides.get();
  return commandsOf().map(({ id, label, key }) => {
    const own = overrides[id.replace(/^editor:/, '')];
    return { id, label, key: own ? keyLabel(own) : key };
  });
};

export function runEditorCommand(id: string): boolean {
  const cmd = commandsOf().find((c) => c.id === id);
  const view = active?.view;
  if (!cmd || !view) return false;
  view.focus();
  cmd.run(view);
  return true;
}

export type Indent = { spaces: boolean; size: number };
export type Eol = 'LF' | 'CRLF';

// A named scope of the syntax tree (scopes.ts); icon is its codicon, depth its nesting.
export type Scope = { name: string; icon: string; from: number; to: number; line: number; depth: number };

export type EditorStatus = {
  view: EditorView;
  path: string;
  line: number;
  col: number;
  selected: number;
  selections: number;
  indent: Indent;
  // Where the indent came from, for the status bar tooltip.
  indentFrom: string;
  eol: Eol;
  encoding: Encoding;
  // Where the encoding came from, for the status bar tooltip.
  encodingFrom: string;
  language: string;
  scopes: Scope[];
};

// What the status bar shows for the editor on screen; null while no file view is mounted.
export const editorStatus = createStore<EditorStatus | null>(null);

// TypeScript diagnostics of the file view (ts/tsClient.ts), counted for the status bar; null for other files.
// Whether tsserver or pyright is starting or loading its project (tsApi tracks it), for the language item's spinner.
export const languageLoading = createStore({ ts: false, py: false });
export const tsProblems = createStore<{ view: EditorView; errors: number; warnings: number } | null>(null);
// The Problems panel's whole-project error and warning totals while its Whole project toggle is on.
export const projectCounts = createStore<{ errors: number; warnings: number } | null>(null);

const LANG_NAMES: Record<string, string> = {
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
  diff: 'Diff',
  dockerfile: 'Dockerfile',
  makefile: 'Makefile',
  ini: 'Ini',
  env: 'Dotenv',
};

// The status bar's name for a file path or a language id; 'plaintext' and unknown files are Plain Text.
export const languageName = (path: string) => LANG_NAMES[codeLang(path) ?? ''] ?? 'Plain Text';

// Change Language Mode: the language id picked per file path for this session, and whether the pick is open.
export const languageModes = createStore<ReadonlyMap<string, string>>(new Map());
export const languagePick = createStore(false);
export const LANGUAGE_MODES = ['plaintext', ...Object.keys(LANG_NAMES)]
  .map((id) => ({ value: id, label: languageName(id) }))
  .sort((a, b) => a.label.localeCompare(b.label));
export const changeLanguageMode = () => {
  languagePick.set(true);
  return true;
};
