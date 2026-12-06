import type { HTMLAttributes, ReactNode, Ref } from 'react';
import { cx } from './util';

// A board tile: sidebar fill, dialog radius, the whole tile a button, and an optional More over its top right corner
// that shows on hover or focus on the tile's own fill, so nothing reflows.
export function Tile({
  more,
  className,
  children,
  ref,
  tabIndex = 0,
  ...rest
}: HTMLAttributes<HTMLDivElement> & { more?: ReactNode; ref?: Ref<HTMLDivElement> }) {
  return (
    <div ref={ref} role="button" tabIndex={tabIndex} className={cx('ui-tile', className)} {...rest}>
      {children}
      {more != null && <span className="ui-tile-more">{more}</span>}
    </div>
  );
}
