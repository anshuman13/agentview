import type { ComponentPropsWithoutRef, ElementType, ReactNode } from 'react';
import { cx } from './util';

export type TextRole = 'body' | 'meta' | 'caption' | 'label' | 'reading';
export type TextTone = 'default' | 'muted' | 'danger' | 'ok';

// Running text in one type role; features stop writing font CSS.
export function Text({
  role = 'body',
  tone = 'default',
  as: As = 'p',
  truncate,
  className,
  children,
  ...rest
}: {
  role?: TextRole;
  tone?: TextTone;
  as?: 'p' | 'span' | 'div';
  truncate?: boolean;
} & Omit<ComponentPropsWithoutRef<'p'>, 'role' | 'children'> & { children?: ReactNode }) {
  const El = As as ElementType;
  return (
    <El
      className={cx(
        'ui-text',
        `ui-text-${role}`,
        tone !== 'default' && `ui-tone-${tone}`,
        truncate && 'ui-truncate',
        className,
      )}
      {...rest}
    >
      {children}
    </El>
  );
}

export type HeadingRole = 'large-title' | 'title' | 'headline' | 'section';
const ROLE_BY_LEVEL: Record<1 | 2 | 3 | 4, HeadingRole> = { 1: 'large-title', 2: 'title', 3: 'headline', 4: 'section' };

// A heading: level sets the element, role the look (one step per level by default).
export function Heading({
  level = 2,
  role,
  truncate,
  className,
  children,
  ...rest
}: {
  level?: 1 | 2 | 3 | 4;
  role?: HeadingRole;
  truncate?: boolean;
} & Omit<ComponentPropsWithoutRef<'h2'>, 'role' | 'children'> & { children?: ReactNode }) {
  const El = `h${level}` as ElementType;
  return (
    <El
      className={cx('ui-heading', `ui-heading-${role ?? ROLE_BY_LEVEL[level]}`, truncate && 'ui-truncate', className)}
      {...rest}
    >
      {children}
    </El>
  );
}

// An inline link in --link with the focus ring; external opens a new tab.
export function Link({
  href,
  external,
  quiet,
  className,
  children,
  ...rest
}: {
  href: string;
  external?: boolean;
  quiet?: boolean;
} & Omit<ComponentPropsWithoutRef<'a'>, 'href' | 'children'> & { children?: ReactNode }) {
  return (
    <a
      href={href}
      className={cx('ui-link', quiet && 'ui-link-quiet', className)}
      {...(external && { target: '_blank', rel: 'noopener noreferrer' })}
      {...rest}
    >
      {children}
    </a>
  );
}
