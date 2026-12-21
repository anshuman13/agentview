import { IconButton } from '../../ui';
import { gutterOn, toggleGutter } from './blameStore';

export function BlameToggle() {
  const on = gutterOn.use();
  return <IconButton toolbar icon="person" label="Blame gutter" on={on} onClick={toggleGutter} />;
}
