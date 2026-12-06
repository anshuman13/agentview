import { IconButton, Tile } from '../../../ui';
import { Story } from '../../parts';

export default function TileDemo() {
  return (
    <>
      <Story label="plain">
        <div className="ds-list">
          <Tile tabIndex={0} aria-label="Usage strip">
            Usage strip
          </Tile>
        </div>
      </Story>
      <Story label="with More">
        <div className="ds-list">
          <Tile tabIndex={0} aria-label="Sessions sidebar" more={<IconButton icon="kebab-horizontal" label="More" />}>
            Sessions sidebar
          </Tile>
        </div>
      </Story>
    </>
  );
}
