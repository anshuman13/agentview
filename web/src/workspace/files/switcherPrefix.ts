import { setUi } from '../../app/store';

// What the ⌘P switcher opens with: '@' symbols of the file, '#' symbols of the project, ':' a line. A pick handler,
// such as Compare Active File With..., takes the chosen file in place of opening it.
export type SwitcherPick = { placeholder: string; run: (path: string) => void };
let prefix = '';
let pick: SwitcherPick | null = null;
export function openSwitcher(start = '', onPick: SwitcherPick | null = null) {
  prefix = start;
  pick = onPick;
  setUi({ switcherOpen: true });
}
export function takePrefix() {
  const p = prefix;
  prefix = '';
  return p;
}
export function takePick() {
  const p = pick;
  pick = null;
  return p;
}
