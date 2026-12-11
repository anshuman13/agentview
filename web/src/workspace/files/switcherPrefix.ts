import { setUi } from '../../app/store';

// What the ⌘P switcher opens with: '@' symbols of the file, '#' symbols of the project, ':' a line.
let prefix = '';
export function openSwitcher(start = '') {
  prefix = start;
  setUi({ switcherOpen: true });
}
export function takePrefix() {
  const p = prefix;
  prefix = '';
  return p;
}
