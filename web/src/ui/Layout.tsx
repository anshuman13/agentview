import type { ComponentPropsWithoutRef, CSSProperties, ElementType, ReactNode } from 'react';
import { cx } from './util';

export const cssVars = (vars: Record<`--${string}`, string | number>) => vars as CSSProperties;

// Space steps: the --sp-* names, never pixel numbers.
export type Gap = '0' | '2' | '4' | '6' | '8' | '12' | '16' | '24';
export const GAPS: readonly Gap[] = ['0', '2', '4', '6', '8', '12', '16', '24'];

type Box = Omit<ComponentPropsWithoutRef<'div'>, 'children'> & { children?: ReactNode };

export function Stack({
  gap = '12',
  align = 'stretch',
  as: As = 'div',
  className,
  children,
  ...rest
}: {
  gap?: Gap;
  align?: 'stretch' | 'start' | 'center' | 'end';
  as?: 'div' | 'section' | 'ul' | 'ol' | 'header' | 'footer' | 'main' | 'nav' | 'form';
} & Box) {
  const El = As as ElementType;
  return (
    <El className={cx('ui-stack', `ui-gap-${gap}`, align !== 'stretch' && `ui-align-${align}`, className)} {...rest}>
      {children}
    </El>
  );
}

export function Inline({
  gap = '8',
  wrap,
  justify = 'start',
  align = 'center',
  className,
  children,
  ...rest
}: {
  gap?: Gap;
  wrap?: boolean;
  justify?: 'start' | 'between' | 'end' | 'center';
  align?: 'center' | 'start' | 'baseline' | 'stretch';
} & Box) {
  return (
    <div
      className={cx(
        'ui-inline',
        `ui-gap-${gap}`,
        wrap && 'ui-wrap',
        justify !== 'start' && `ui-justify-${justify}`,
        align !== 'center' && `ui-align-${align}`,
        className,
      )}
      {...rest}
    >
      {children}
    </div>
  );
}
