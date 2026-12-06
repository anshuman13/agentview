import type { ReactNode } from 'react';
import { cx } from './util';

// A key or key combination shown in text: 11px muted on a 1px border.
export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return <kbd className={cx('kbd', className)}>{children}</kbd>;
}
