import { createStore } from '../../../ui/hooks/createStore';
import { command, save, stored } from '../../../ui/util';

const STORE = 'agentview.keybindings';

// The editor keys changed on the Keyboard Shortcuts page, by binding id, kept per browser.
export const keyOverrides = createStore<Record<string, string>>(stored(STORE, {}));

export function setKeyOverride(id: string, key: string | null) {
  const next = { ...keyOverrides.get() };
  if (key === null) delete next[id];
  else next[id] = key;
  save(STORE, next);
  keyOverrides.set(next);
}

type Keyed = { id?: string; key?: string; label?: string };

// The bindings with each overridden id's key swapped in; bindings without an id keep theirs.
export const withOverrides = <T extends Keyed>(bindings: T[], overrides: Record<string, string>): T[] =>
  bindings.map((b) => (b.id && overrides[b.id] ? { ...b, key: overrides[b.id] } : b));

const ORDER = ['Ctrl', 'Shift', 'Alt', 'Mod', 'Meta'];

// A key with each stroke's modifiers in one order, so 'Mod-Shift-k' and 'Shift-Mod-k' compare equal.
export function normalKey(key: string): string {
  return key
    .split(' ')
    .map((stroke) => {
      const parts = stroke.split(/-(?!$)/);
      const name = parts.pop() ?? '';
      return [...ORDER.filter((m) => parts.includes(m)), name.length === 1 ? name.toLowerCase() : name].join('-');
    })
    .join(' ');
}

// The other bindings a key clashes with: the same key, or a chord that starts with it, or the first stroke of it.
export function keyConflicts(bindings: Keyed[], id: string, key: string): string[] {
  const k = normalKey(key);
  return bindings
    .filter((b) => b.id !== id && b.key)
    .filter((b) => {
      const other = normalKey(b.key ?? '');
      return other === k || other.startsWith(`${k} `) || k.startsWith(`${other} `);
    })
    .map((b) => b.label ?? b.key ?? '');
}

const CODES: Record<string, string> = {
  Slash: '/',
  Backslash: '\\',
  BracketLeft: '[',
  BracketRight: ']',
  Comma: ',',
  Period: '.',
  Semicolon: ';',
  Quote: "'",
  Minus: '-',
  Equal: '=',
  Backquote: '`',
  Space: 'Space',
};

// One pressed stroke in CodeMirror's form ('Shift-Mod-k'), by physical key so ⌥ letters on a Mac name the letter;
// null for a lone modifier.
export function strokeOf(
  e: Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>,
  mac: boolean,
): string | null {
  if (['Meta', 'Control', 'Alt', 'Shift', 'CapsLock'].includes(e.key)) return null;
  const name = /^Key[A-Z]$/.test(e.code)
    ? e.code.slice(3).toLowerCase()
    : /^Digit\d$/.test(e.code)
      ? e.code.slice(5)
      : (CODES[e.code] ?? e.key);
  const mods = [
    (mac ? e.ctrlKey : false) && 'Ctrl',
    e.shiftKey && 'Shift',
    e.altKey && 'Alt',
    (mac ? e.metaKey : e.ctrlKey) && 'Mod',
    !mac && e.metaKey && 'Meta',
  ].filter(Boolean);
  return [...mods, name].join('-');
}

let pending = false;
// Opens Settings at its Keyboard Shortcuts group (⌘K ⌘S and Preferences: Open Keyboard Shortcuts).
export function openKeybindings() {
  pending = true;
  command('page:settings');
  window.dispatchEvent(new Event('settings:keybindings'));
  return true;
}
// Whether an open is waiting for Settings to show the group; Settings clears it once shown.
export const keybindingsPending = () => pending;
export const clearKeybindingsOpen = () => {
  pending = false;
};
