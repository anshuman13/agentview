import { IconButton } from '../../ui';
import { gutterOn, toggleGutter } from './blameStore';

// The editor toolbar's switch for the blame gutter.
export function BlameToggle() {
  const on = gutterOn.use();
  return <IconButton toolbar icon="person" label="Blame gutter" on={on} onClick={toggleGutter} />;
}
