import { keyLabel } from '../commands';
import { keyOverrides, normalKey, strokeOf } from './keybindings';

type Bound = { id: string; key: string; label: string };
export type KeyRow = Bound & { when: 'Editor' | 'Workbench'; user: boolean };

// The window's keys outside the editor's own keymap (useWorkbenchKeys, the palette, the file tabs); ids start with
// 'workbench.' so they never clash with an editor binding's id.
export const WORKBENCH_KEYS: Bound[] = [
  { id: 'workbench.quickOpen', key: 'Mod-p', label: 'Go to File' },
  { id: 'workbench.palette', key: 'Shift-Mod-p', label: 'Show All Commands' },
  { id: 'workbench.find', key: 'Mod-f', label: 'Find in Chat or Codex' },
  { id: 'workbench.symbol', key: 'Shift-Mod-o', label: 'Go to Symbol in Editor' },
  { id: 'workbench.workspaceSymbol', key: 'Mod-t', label: 'Go to Symbol in Workspace' },
  { id: 'workbench.repo', key: 'Mod-o', label: 'Chat: Open Repository' },
  { id: 'workbench.sideChat', key: 'Mod-;', label: 'Chat: Ask in a Side Chat' },
  { id: 'workbench.toggleChat', key: 'Alt-Mod-b', label: 'View: Toggle Chat' },
  { id: 'workbench.toggleSidebar', key: 'Mod-b', label: 'View: Toggle Left Sidebar' },
  { id: 'workbench.terminal', key: 'Mod-j', label: 'View: Toggle Terminal' },
  { id: 'workbench.switchEditor', key: 'Mod-e', label: 'View: Switch File and Browser' },
  { id: 'workbench.settings', key: 'Mod-,', label: 'Preferences: Open Settings' },
  { id: 'workbench.assistant', key: 'Mod-i', label: 'Focus the Assistant' },
  { id: 'workbench.keybindings', key: 'Mod-k Mod-s', label: 'Preferences: Open Keyboard Shortcuts' },
  { id: 'workbench.new', key: 'Mod-n', label: 'File: New Untitled Text File' },
  { id: 'workbench.saveAs', key: 'Shift-Mod-s', label: 'File: Save As' },
  { id: 'workbench.close', key: 'Mod-w', label: 'View: Close Editor' },
  { id: 'workbench.reopen', key: 'Shift-Mod-t', label: 'View: Reopen Closed Editor' },
  { id: 'workbench.prev', key: 'Alt-Mod-ArrowLeft', label: 'View: Open Previous Editor' },
  { id: 'workbench.next', key: 'Alt-Mod-ArrowRight', label: 'View: Open Next Editor' },
  { id: 'workbench.prevBracket', key: 'Shift-Mod-[', label: 'View: Open Previous Editor' },
  { id: 'workbench.nextBracket', key: 'Shift-Mod-]', label: 'View: Open Next Editor' },
  { id: 'workbench.prevTab', key: 'Ctrl-Shift-Tab', label: 'View: Open Previous Editor' },
  { id: 'workbench.nextTab', key: 'Ctrl-Tab', label: 'View: Open Next Editor' },
  { id: 'workbench.split', key: 'Mod-\\', label: 'View: Split Editor' },
  { id: 'workbench.group1', key: 'Mod-1', label: 'View: Focus First Editor Group' },
  { id: 'workbench.group2', key: 'Mod-2', label: 'View: Focus Second Editor Group' },
  { id: 'workbench.movePrev', key: 'Ctrl-Mod-ArrowLeft', label: 'View: Move Editor into Left Group' },
  { id: 'workbench.moveNext', key: 'Ctrl-Mod-ArrowRight', label: 'View: Move Editor into Right Group' },
];

export const workbenchKey = (id: string, overrides = keyOverrides.get()) =>
  overrides[id] ?? WORKBENCH_KEYS.find((b) => b.id === id)?.key ?? '';

// The key as the palette shows it ('⇧⌘P'), with the Keyboard Shortcuts change if there is one.
export const workbenchLabel = (id: string) => keyLabel(workbenchKey(id));

// Every rebindable key for the Keyboard Shortcuts table: the editor's commands, then the workbench's.
export function keyRows(editor: { id?: string; key?: string; label?: string }[], overrides: Record<string, string>) {
  const rows: KeyRow[] = editor.flatMap((b) =>
    b.id && b.label && !b.id.startsWith('workbench.')
      ? [
          {
            id: b.id,
            label: b.label,
            key: overrides[b.id] ?? b.key ?? '',
            when: 'Editor' as const,
            user: !!overrides[b.id],
          },
        ]
      : [],
  );
  return rows.concat(
    WORKBENCH_KEYS.map((b) => ({
      ...b,
      key: workbenchKey(b.id, overrides),
      when: 'Workbench',
      user: !!overrides[b.id],
    })),
  );
}

// A pressed stroke with a modifier, in CodeMirror's form; plain typing gives null.
export function commandStroke(e: KeyboardEvent, mac: boolean) {
  const stroke = strokeOf(e, mac);
  return stroke && /(^|-)(Mod|Ctrl|Alt|Meta)-/.test(stroke) ? stroke : null;
}

// Whether the strokes (one, or a chord's two) are the workbench key of the id.
export const isWorkbenchKey = (strokes: string, id: string, overrides = keyOverrides.get()) =>
  normalKey(strokes) === normalKey(workbenchKey(id, overrides));

// Whether a stroke is the first of a workbench chord.
export const startsChord = (stroke: string, overrides = keyOverrides.get()) =>
  WORKBENCH_KEYS.some((b) => normalKey(workbenchKey(b.id, overrides)).startsWith(`${normalKey(stroke)} `));
