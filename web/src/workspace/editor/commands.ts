import type { EditorView } from '@codemirror/view';
import { createStore } from '../../ui/hooks/createStore';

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

// The palette rows: the editor's commands while a file is shown, none otherwise.
export const activeEditorCommands = () => commandsOf().map(({ id, label, key }) => ({ id, label, key }));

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
  eol: Eol;
  language: string;
  scopes: Scope[];
};

// What the status bar shows for the editor on screen; null while no file view is mounted.
export const editorStatus = createStore<EditorStatus | null>(null);

// TypeScript diagnostics of the file view (ts/tsClient.ts), counted for the status bar; null for other files.
export const tsProblems = createStore<{ view: EditorView; errors: number; warnings: number } | null>(null);
